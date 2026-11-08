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

test('recognition closes latest open record even when check-in was on previous day', async () => {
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
    record.check_in = new Date(Date.now() - 24 * 60 * 60 * 1000);
    await record.save();

    const checkOut = await request(app)
        .post('/api/attendance/recognize')
        .send({ embedding, device_id: 'CAM-001' })
        .expect(200);

    assert.equal(checkOut.body.action, 'check-out');

    const records = await Attendance.find({ employee_id: 'emp-night-001' });
    assert.equal(records.length, 1);
    assert.ok(records[0].check_out);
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

    await request(app)
        .post('/api/sync/employees')
        .set('x-sync-secret', process.env.SYNC_SECRET)
        .send({
            employees: [{
                employee_id: 'emp-sync-001',
                employee_code: 'EMP-SYNC-001',
                full_name: 'Synced Employee',
                status: 'Active',
                face_embedding: embedding,
            }],
        })
        .expect(200);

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

