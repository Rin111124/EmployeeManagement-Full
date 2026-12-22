process.env.NODE_ENV = 'test';
process.env.SYNC_SECRET = 'test-sync-secret-at-least-32-chars';

const test = require('node:test');
const assert = require('node:assert/strict');
const mongoose = require('mongoose');
const request = require('supertest');
const { MongoMemoryServer } = require('mongodb-memory-server');
const app = require('../src/app');
const Attendance = require('../src/models/Attendance');
const LocalEmployee = require('../src/models/LocalEmployee');

let mongo;

test.before(async () => {
    mongo = await MongoMemoryServer.create();
    await mongoose.connect(mongo.getUri());
});

test.afterEach(async () => {
    await Attendance.deleteMany({});
    await LocalEmployee.deleteMany({});
});

test.after(async () => {
    await mongoose.disconnect();
    await mongo.stop();
});

function unitEmbedding(seed = 1) {
    const vector = Array.from({ length: 512 }, (_, index) => ((index + seed) % 17) - 8);
    const norm = Math.sqrt(vector.reduce((sum, value) => sum + value * value, 0));
    return vector.map((value) => value / norm);
}

test('enroll stores face embedding and recognition creates check-in/check-out', async () => {
    const embedding = unitEmbedding();

    const enroll = await request(app)
        .post('/api/registration/enroll')
        .send({
            employee_id: 'emp-001',
            full_name: 'Test Employee',
            embedding,
            device_id: 'CAM-001',
        })
        .expect(200);

    assert.equal(enroll.body.success, true);

    const checkIn = await request(app)
        .post('/api/attendance/recognize')
        .send({ embedding, device_id: 'CAM-001' })
        .expect(200);

    assert.equal(checkIn.body.success, true);
    assert.equal(checkIn.body.action, 'check-in');
    assert.equal(checkIn.body.employee.employee_id, 'emp-001');

    const repeat = await request(app).post('/api/attendance/recognize')
        .send({ embedding, device_id: 'CAM-001', idempotency_key: 'second-scan-001' }).expect(200);
    assert.equal(repeat.body.duplicate, true);
    await Attendance.updateOne({ employee_id: 'emp-001' }, { check_in: new Date(Date.now() - 3600000) });
    const checkOut = await request(app)
        .post('/api/attendance/recognize')
        .send({ embedding, device_id: 'CAM-001' })
        .expect(200);

    assert.equal(checkOut.body.success, true);
    assert.equal(checkOut.body.action, 'check-out');

    const record = await Attendance.findOne({ employee_id: 'emp-001' });
    assert.ok(record.check_in);
    assert.ok(record.check_out);
    assert.equal(record.device_id, 'CAM-001');
});

test('a forgotten check-in from three days ago is flagged instead of being paired', async () => {
    const embedding = unitEmbedding(8);

    await request(app)
        .post('/api/registration/enroll')
        .send({
            employee_id: 'emp-night-001',
            full_name: 'Night Shift Employee',
            embedding,
            device_id: 'CAM-001',
        })
        .expect(200);

    await request(app)
        .post('/api/attendance/recognize')
        .send({ embedding, device_id: 'CAM-001' })
        .expect(200);

    const record = await Attendance.findOne({ employee_id: 'emp-night-001' });
    record.check_in = new Date(Date.now() - 72 * 60 * 60 * 1000);
    await record.save();

    const checkOut = await request(app)
        .post('/api/attendance/recognize')
        .send({ embedding, device_id: 'CAM-001' })
        .expect(200);

    assert.equal(checkOut.body.action, 'check-in');
    const records = await Attendance.find({ employee_id: 'emp-night-001' }).sort({ check_in: 1 });
    assert.equal(records.length, 2);
    assert.equal(records[0].pairing_closed, true);
    assert.equal(records[0].review_status, 'pending');
    assert.ok(!records[0].check_out);
    assert.equal(records[1].pairing_closed, false);
});

test('recognition rejects invalid payload and unknown embeddings', async () => {
    await request(app)
        .post('/api/attendance/recognize')
        .send({ embedding: [], device_id: 'CAM-001' })
        .expect(400);

    await LocalEmployee.create({
        employee_id: 'emp-002',
        full_name: 'Other Employee',
        face_embedding: unitEmbedding(2),
    });

    const response = await request(app)
        .post('/api/attendance/recognize')
        .send({ embedding: unitEmbedding(9), device_id: 'CAM-001' })
        .expect(404);

    assert.equal(response.body.success, false);
});

test('recognition reports when no employee faces are enrolled', async () => {
    const response = await request(app)
        .post('/api/attendance/recognize')
        .send({ embedding: unitEmbedding(), device_id: 'CAM-001' })
        .expect(404);

    assert.equal(response.body.success, false);
    assert.equal(response.body.code, 'NO_ENROLLED_FACE');
    assert.equal(response.body.confidence, -1);
});

test('employee sync restores face embeddings from admin payload', async () => {
    const embedding = unitEmbedding(4);

    const crypto = require('node:crypto');
    const { encryptJSON } = require('../src/utils/cryptoVault');
    const body = JSON.stringify({
        employees: [{
            employee_id: 'emp-sync-001', department: null,
            employee_code: 'EMP-SYNC-001', full_name: 'Synced Employee',
            status: 'Active', face_embedding_ciphertext: encryptJSON(embedding),
        }],
    });
    const timestamp = String(Date.now());
    const hash = crypto.createHash('sha256').update(body).digest('hex');
    const signature = crypto.createHmac('sha256', process.env.SYNC_SECRET)
        .update(timestamp + ':' + hash).digest('hex');
    const send = data => request(app).post('/api/sync/employees')
        .set('x-sync-timestamp', timestamp).set('x-sync-signature', signature)
        .type('json').send(data);
    await send(body.replace('Synced', 'Other')).expect(401);
    await send(body).expect(200);
    await send(body).expect(409);

    const synced = await LocalEmployee.findOne({ employee_id: 'emp-sync-001' });
    assert.ok(synced);
    assert.equal(synced.getDecryptedEmbedding().length, 512);
});

test('recognition rejects spoofed attacks when liveness verification fails', async () => {
    const embedding = unitEmbedding(1);

    await LocalEmployee.create({
        employee_id: 'emp-live-001',
        employee_code: 'EMP-LIVE-001',
        full_name: 'Live Employee',
        status: 'Active',
        face_embedding: embedding,
    });

    // 1. Explicit fake / printed image flag
    const fakeResponse = await request(app)
        .post('/api/attendance/recognize')
        .send({
            embedding,
            device_id: 'CAM-001',
            is_live: false,
        })
        .expect(403);

    assert.equal(fakeResponse.body.success, false);
    assert.equal(fakeResponse.body.code, 'LIVENESS_FAILED');

    // 2. Low liveness score (e.g. 0.45 < 0.70)
    const lowScoreResponse = await request(app)
        .post('/api/attendance/recognize')
        .send({
            embedding,
            device_id: 'CAM-001',
            liveness_score: 0.45,
        })
        .expect(403);

    assert.equal(lowScoreResponse.body.success, false);
    assert.equal(lowScoreResponse.body.code, 'LIVENESS_FAILED');

    // 3. Missing liveness when REQUIRE_LIVENESS is enabled
    process.env.REQUIRE_LIVENESS = 'true';
    try {
        const missingLivenessResponse = await request(app)
            .post('/api/attendance/recognize')
            .send({
                embedding,
                device_id: 'CAM-001',
            })
            .expect(403);

        assert.equal(missingLivenessResponse.body.success, false);
        assert.equal(missingLivenessResponse.body.code, 'LIVENESS_FAILED');
    } finally {
        delete process.env.REQUIRE_LIVENESS;
    }
});

test('Phase 2: challenge-response flow prevents replay attacks', async () => {
    const embedding = unitEmbedding(3);

    await LocalEmployee.create({
        employee_id: 'emp-ch-001',
        employee_code: 'EMP-CH-001',
        full_name: 'Challenge Employee',
        status: 'Active',
        face_embedding: embedding,
    });

    // 1. Issue a challenge token
    const challengeRes = await request(app)
        .post('/api/attendance/challenge')
        .send({ device_id: 'CAM-CHALLENGE-01' })
        .expect(201);

    assert.equal(challengeRes.body.success, true);
    assert.ok(challengeRes.body.challenge_token);
    assert.equal(challengeRes.body.expires_in_seconds, 30);
    const challengeToken = challengeRes.body.challenge_token;

    // 2. First check-in with this challenge succeeds
    const checkInRes = await request(app)
        .post('/api/attendance/recognize')
        .send({
            embedding,
            device_id: 'CAM-CHALLENGE-01',
            challenge_token: challengeToken,
            liveness_score: 0.95,
            is_live: true,
        })
        .expect(200);

    assert.equal(checkInRes.body.success, true);
    assert.equal(checkInRes.body.action, 'check-in');

    // 3. Second check-in reusing the same challenge MUST be rejected with 403 INVALID_CHALLENGE
    const replayRes = await request(app)
        .post('/api/attendance/recognize')
        .send({
            embedding,
            device_id: 'CAM-CHALLENGE-01',
            challenge_token: challengeToken,
            liveness_score: 0.95,
            is_live: true,
        })
        .expect(403);

    assert.equal(replayRes.body.success, false);
    assert.equal(replayRes.body.code, 'INVALID_CHALLENGE');
});

test('Phase 2: offline queue policy puts unverified records into pending_review', async () => {
    const embedding = unitEmbedding(5);

    await LocalEmployee.create({
        employee_id: 'emp-off-001',
        employee_code: 'EMP-OFF-001',
        full_name: 'Offline Employee',
        status: 'Active',
        face_embedding: embedding,
    });

    const capturedTime = new Date(Date.now() - 3600 * 1000).toISOString();

    const offlineRes = await request(app)
        .post('/api/attendance/recognize')
        .send({
            embedding,
            device_id: 'CAM-OFFLINE-01',
            is_offline: true,
            offline_captured_at: capturedTime,
            idempotency_key: 'offline-001',
        })
        .expect(200);

    assert.equal(offlineRes.body.success, true);
    assert.equal(offlineRes.body.review_status, 'pending');
    assert.equal(offlineRes.body.review_reason, 'OFFLINE_SYNC_UNVERIFIED_LIVENESS');

    const savedRecord = await Attendance.findOne({ employee_id: 'emp-off-001' });
    assert.ok(savedRecord);
    assert.equal(savedRecord.status, 'pending_review');
    assert.equal(savedRecord.review_status, 'pending');
    assert.equal(savedRecord.is_offline, true);
    const retry = await request(app).post('/api/attendance/recognize').send({
        embedding, device_id: 'CAM-OFFLINE-01', is_offline: true, offline_captured_at: capturedTime,
        idempotency_key: 'offline-001',
    }).expect(200);
    assert.equal(retry.body.duplicate, true);
    const exit = await request(app).post('/api/attendance/recognize')
        .send({ embedding, device_id: 'CAM-OFFLINE-01' }).expect(200);
    assert.equal(exit.body.action, 'check-out');
    assert.equal(exit.body.review_status, 'pending');
    assert.equal((await Attendance.findById(savedRecord._id)).is_offline, true);
});

test('Phase 2: rate limiter restricts excessive challenge requests', async () => {
    let limited = false;
    for (let i = 0; i < 65; i++) {
        const res = await request(app)
            .post('/api/attendance/challenge')
            .set('x-enable-rate-limit', 'true')
            .send({ device_id: 'CAM-SPAM-01' });

        if (res.status === 429) {
            limited = true;
            assert.equal(res.body.code, 'RATE_LIMIT_EXCEEDED');
            break;
        }
    }
    assert.equal(limited, true, 'Rate limiter should have triggered 429 status');
});


test('Ambiguous high scores do not create an attendance entry, including offline submissions', async () => {
    const embedding = unitEmbedding(1);
    for (const id of ['person-1', 'person-2']) {
        await LocalEmployee.create({ employee_id: id, full_name: id, face_embedding: embedding });
    }
    for (const is_offline of [false, true]) {
        const res = await request(app).post('/api/attendance/recognize')
            .send({ embedding, device_id: 'CAM-001', is_offline }).expect(409);
        assert.equal(res.body.code, 'AMBIGUOUS_FACE');
        assert.equal(res.body.employee, undefined);
    }
    await request(app).post('/api/attendance/recognize')
        .send({ embedding, device_id: 'CAM-001', is_live: false, monitoring_mode: true }).expect(403);
    assert.equal(await Attendance.countDocuments(), 0);
});

test('Global top two include employees after the old 2000-template cutoff', async () => {
    const { rankCandidates } = require('../src/utils/faceMatching');
    const similar = { embedding: unitEmbedding(2), employee: 'runner' };
    const pool = Array(2001).fill(similar);
    pool.push({ employee: 'winner', embedding: unitEmbedding(1) });
    const ranked = await rankCandidates(unitEmbedding(1), pool);
    assert.equal(ranked.bestMatch, 'winner');
    assert.ok(ranked.secondBestSimilarity > 0 && ranked.secondBestSimilarity < ranked.maxSimilarity);
});

test('A server-selected action can complete a check-in with evidence for that action', async t => {
    const { createAiAttestation } = require('../src/utils/aiAttestation');
    const env = require('../src/config/env');
    const oldMode = process.env.ACTIVE_LIVENESS_MODE;
    const oldSecret = env.aiAttestationSecret;
    t.after(() => {
        if (oldMode == null) delete process.env.ACTIVE_LIVENESS_MODE;
        else process.env.ACTIVE_LIVENESS_MODE = oldMode;
        env.aiAttestationSecret = oldSecret;
    });
    env.aiAttestationSecret = 'test-only-kiosk-service-signing-secret';
    process.env.ACTIVE_LIVENESS_MODE = 'always';
    const embedding = unitEmbedding(7);
    const device_id = 'KIOSK-ACTIVE-01';
    await LocalEmployee.create({ employee_id: 'active-1', full_name: 'Active test', face_embedding: embedding });
    const issued = await request(app).post('/api/attendance/challenge').send({ device_id }).expect(201);
    const { challenge_token, action_required } = issued.body;
    assert.ok(['turn_left', 'turn_right', 'nod'].includes(action_required));
    const result = { embedding, is_live: true, liveness_score: 0.98, liveness: { method: 'rgb-pad-model' },
        action_challenge: { required: action_required, verified: true } };
    const ai_attestation = createAiAttestation(result, env.aiAttestationSecret, Date.now(), undefined, device_id, challenge_token);
    const response = await request(app).post('/api/attendance/recognize')
        .send({ ...result, device_id, challenge_token, ai_attestation, action_required }).expect(200);
    assert.equal(response.body.action, 'check-in');
});

test('Late offline scan is retained as a review event and never opens a second interval', async () => {
    const embedding = unitEmbedding(9);
    const employee_id = 'out-of-order';
    await LocalEmployee.create({ employee_id, employee_code: employee_id, full_name: 'Order Test', status: 'Active', face_embedding: embedding });
    const scan = data => request(app).post('/api/attendance/recognize').send({ device_id: 'KIOSK', embedding, ...data });
    await scan({ idempotency_key: 'actual-online' }).expect(200);
    const late = { idempotency_key: 'old-offline', is_offline: true,
        offline_captured_at: new Date(Date.now() - 3600000).toISOString() };
    const result = await scan(late).expect(200);
    assert.equal(result.body.action, 'review');
    assert.match(result.body.review_reason, /SCAN_OUT_OF_ORDER/);
    assert.equal((await scan(late).expect(200)).body.duplicate, true);
    assert.equal(await Attendance.countDocuments({ employee_id, check_out: null }), 1);
});

test('Simultaneous kiosk scans cannot create multiple active entries', async () => {
    const embedding = unitEmbedding(10);
    const employee_id = 'two-kiosks';
    await LocalEmployee.create({ employee_id, employee_code: employee_id, full_name: 'Race Test', status: 'Active', face_embedding: embedding });
    const results = await Promise.all(['A', 'B'].map(device => request(app).post('/api/attendance/recognize')
        .send({ device_id: 'CAM-' + device, embedding, idempotency_key: 'simultaneous-' + device })));
    assert.equal(results.filter(r => r.body.action === 'check-in').length, 1);
    assert.ok(results.every(r => [200, 409].includes(r.status)));
    assert.equal(await Attendance.countDocuments({ employee_id, check_out: null }), 1);
});

test('Synced shift deadline overrides the default duration cap and overnight scans can still close', async () => {
    const employee_id = 'scheduled';
    const embedding = unitEmbedding(12);
    const now = Date.now();
    const start = new Date(now - 8 * 3600000);
    const date = new Date(+start + 7 * 3600000).toISOString().slice(0, 10);
    await LocalEmployee.create({ employee_id, employee_code: employee_id, full_name: 'Shift Test', status: 'Active',
        face_embedding: embedding, shift_ends: [{ date, end: new Date(now - 5 * 3600000) }] });
    const row = await Attendance.create({ employee_id, check_in: start, device_id: 'CAM-1' });
    const scan = () => request(app).post('/api/attendance/recognize').send({ device_id: 'CAM-1', embedding }).expect(200);
    await scan();
    const stale = await Attendance.findById(row._id);
    assert.equal(stale.pairing_closed, true);
    assert.equal(stale.review_status, 'pending');
    assert.ok(!stale.check_out);

    await Attendance.deleteMany({ employee_id });
    const entry = new Date('2026-01-08T15:00:00Z');
    await LocalEmployee.updateOne({ employee_id }, { shift_ends: [{ date: '2026-01-08', end: new Date('2026-01-08T23:00:00Z') }] });
    await Attendance.create({ employee_id, check_in: entry, device_id: 'CAM-1' });
    const exit = await request(app).post('/api/attendance/recognize').send({
        device_id: 'CAM-1', embedding, is_offline: true, offline_captured_at: '2026-01-08T23:00:00Z',
        idempotency_key: 'overnight-clock-out',
    }).expect(200);
    assert.equal(exit.body.action, 'check-out');
});
