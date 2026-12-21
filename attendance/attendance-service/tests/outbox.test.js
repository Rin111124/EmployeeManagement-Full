process.env.NODE_ENV = 'test';
process.env.SYNC_SECRET = 'test-sync-secret-at-least-32-chars';
process.env.ADMIN_URL = 'http://mock-admin:5000/api/v1';

const test = require('node:test');
const assert = require('node:assert/strict');
const mongoose = require('mongoose');
const { MongoMemoryServer } = require('mongodb-memory-server');
const axios = require('axios');
const AttendanceOutbox = require('../src/models/AttendanceOutbox');
const {
    enqueueAttendanceEvent,
    processOutboxBatch,
} = require('../src/services/outbox.service');

let mongo;

test.before(async () => {
    mongo = await MongoMemoryServer.create();
    await mongoose.connect(mongo.getUri());
});

test.afterEach(async () => {
    await AttendanceOutbox.deleteMany({});
});

test.after(async () => {
    await mongoose.disconnect();
    await mongo.stop();
});

test('Outbox: enqueueAttendanceEvent persists record locally with unique event_id', async () => {
    const checkIn = new Date();
    const event = await enqueueAttendanceEvent({
        employee_id: 'EMP-OUTBOX-001',
        check_in: checkIn,
        device_id: 'KIOSK-01',
        confidence: 0.95,
        method: 'face',
    });

    assert.ok(event.event_id, 'Must generate event_id');
    assert.equal(event.status, 'pending');
    assert.equal(event.event_type, 'attendance.checked_in');
    assert.equal(event.payload.employee_id, 'EMP-OUTBOX-001');
    assert.equal(event.retry_count, 0);

    const saved = await AttendanceOutbox.findOne({ event_id: event.event_id });
    assert.ok(saved);
    assert.equal(saved.status, 'pending');
});

test('Outbox: processOutboxBatch marks event completed on successful transmission', async () => {
    const originalPost = axios.post;
    let sentPayload = null;

    axios.post = async (url, data, config) => {
        sentPayload = { url, data, config };
        return { status: 200, data: { success: true } };
    };

    try {
        const event = await enqueueAttendanceEvent({
            employee_id: 'EMP-OUTBOX-002',
            check_in: new Date(),
            device_id: 'KIOSK-02',
        });

        const result = await processOutboxBatch();
        assert.equal(result.processed, 1);
        assert.equal(result.errors, 0);

        assert.ok(sentPayload);
        assert.equal(sentPayload.data.event_id, event.event_id);
        assert.ok(sentPayload.config.headers['x-sync-timestamp'], 'Must include HMAC timestamp');
        assert.ok(sentPayload.config.headers['x-sync-signature'], 'Must include HMAC signature');

        const updated = await AttendanceOutbox.findOne({ event_id: event.event_id });
        assert.equal(updated.status, 'completed');
        assert.ok(updated.processed_at);
        assert.equal(updated.last_error, null);
    } finally {
        axios.post = originalPost;
    }
});


test('Outbox: recover an interrupted scan and tolerate a crash after enqueue', async () => {
    const Attendance = require('../src/models/Attendance');
    const { recoverPendingScans } = require('../src/services/outbox.service');
    const key = require('node:crypto').randomUUID();
    const row = await Attendance.create({
        employee_id: 'EMP-RECOVERY', device_id: 'KIOSK-RECOVERY',
        check_in: new Date(), sync_event_id: key, review_status: 'pending', is_offline: true,
    });
    await recoverPendingScans();
    assert.equal((await Attendance.findById(row._id)).sync_event_id, undefined);
    await Attendance.updateOne({ _id: row._id }, { $set: { sync_event_id: key } });
    await recoverPendingScans();
    assert.equal(await AttendanceOutbox.countDocuments({ event_id: key }), 1);
    const event = await AttendanceOutbox.findOne({ event_id: key });
    assert.equal(event.payload.is_offline, true);
    assert.equal(event.payload.review_status, 'pending');
});
test('Outbox: retry with exponential backoff on failure and transitions to dead_letter', async () => {
    const originalPost = axios.post;

    axios.post = async () => {
        throw new Error('Network Connection Refused');
    };

    try {
        const event = await enqueueAttendanceEvent({
            employee_id: 'EMP-OUTBOX-003',
            check_in: new Date(),
            device_id: 'KIOSK-03',
        });

        // 1st Failure
        const res1 = await processOutboxBatch();
        assert.equal(res1.errors, 1);

        let record = await AttendanceOutbox.findOne({ event_id: event.event_id });
        assert.equal(record.status, 'failed');
        assert.equal(record.retry_count, 1);
        assert.ok(record.last_error.includes('Network Connection Refused'));
        assert.ok(record.next_retry_at > new Date(Date.now() + 1000));

        // Simulate reaching max retries (e.g. 4 retries already, this is the 5th)
        record.retry_count = 4;
        record.next_retry_at = new Date(Date.now() - 1000); // Ready for retry
        await record.save();

        const res2 = await processOutboxBatch();
        assert.equal(res2.errors, 1);

        record = await AttendanceOutbox.findOne({ event_id: event.event_id });
        assert.equal(record.status, 'dead_letter');
        assert.equal(record.retry_count, 5);
    } finally {
        axios.post = originalPost;
    }
});

test('Outbox API: Protected endpoints return DLQ list, stats, and allow manual replay', async () => {
    const request = require('supertest');
    const app = require('../src/app');

    // Create 1 dead letter event and 1 pending event
    await AttendanceOutbox.create({
        event_id: 'DLQ-EVENT-001',
        event_type: 'attendance.checked_in',
        payload: { employee_id: 'EMP-FAIL', check_in: new Date() },
        status: 'dead_letter',
        retry_count: 5,
        max_retries: 5,
        last_error: 'Connection timeout after 5 attempts',
    });

    await AttendanceOutbox.create({
        event_id: 'PENDING-EVENT-002',
        event_type: 'attendance.checked_in',
        payload: { employee_id: 'EMP-OK', check_in: new Date() },
        status: 'pending',
    });

    // 1. Unauthenticated request rejected
    await request(app)
        .get('/api/outbox/stats')
        .expect(401);

    // 2. Authenticated request gets stats
    const statsRes = await request(app)
        .get('/api/outbox/stats')
        .set('x-sync-secret', process.env.SYNC_SECRET)
        .expect(200);

    assert.equal(statsRes.body.data.dead_letter, 1);
    assert.equal(statsRes.body.data.pending, 1);

    // 3. Authenticated request gets DLQ list
    const dlqRes = await request(app)
        .get('/api/outbox/dlq')
        .set('x-sync-secret', process.env.SYNC_SECRET)
        .expect(200);

    assert.equal(dlqRes.body.data.total, 1);
    assert.equal(dlqRes.body.data.events[0].event_id, 'DLQ-EVENT-001');

    // 4. Replay dead-letter event
    const replayRes = await request(app)
        .post('/api/outbox/dlq/DLQ-EVENT-001/retry')
        .set('x-sync-secret', process.env.SYNC_SECRET)
        .expect(200);

    assert.equal(replayRes.body.success, true);
    assert.equal(replayRes.body.data.status, 'pending');
    assert.equal(replayRes.body.data.retry_count, 0);

    const reloaded = await AttendanceOutbox.findOne({ event_id: 'DLQ-EVENT-001' });
    assert.equal(reloaded.status, 'pending');
    assert.equal(reloaded.retry_count, 0);
});

test('Outbox: malformed unmapped employee_id is moved directly to dead_letter without network request', async () => {
    let networkCalled = false;
    const originalPost = axios.post;
    axios.post = async () => {
        networkCalled = true;
        return { status: 200, data: { success: true } };
    };

    try {
        const event = await enqueueAttendanceEvent({
            employee_id: 'EMP-TEST-LIVE-999',
            check_in: new Date(),
            device_id: 'Kiosk-FaceTest-9457',
        });

        const result = await processOutboxBatch();
        assert.equal(result.processed, 0);
        assert.equal(result.errors, 1);
        assert.equal(networkCalled, false, 'Network MUST NOT be called for invalid employee_id format');

        const saved = await AttendanceOutbox.findOne({ event_id: event.event_id });
        assert.equal(saved.status, 'dead_letter');
        assert.equal(saved.reconciliation_status, 'unresolvable');
        assert.ok(saved.last_error.includes('Invalid employee_id format'));
        assert.ok(saved.error_details);
    } finally {
        axios.post = originalPost;
    }
});

test('Outbox: replay rejects unresolvable dead_letter event', async () => {
    const event = await AttendanceOutbox.create({
        event_id: 'DLQ-UNRESOLVABLE-999',
        event_type: 'attendance.checked_in',
        payload: { employee_id: 'EMP-TEST-LIVE-999', check_in: new Date() },
        status: 'dead_letter',
        retry_count: 5,
        max_retries: 5,
        last_error: 'Unresolvable',
    });

    const { replayDeadLetterEvent } = require('../src/services/outbox.service');
    await assert.rejects(
        async () => {
            await replayDeadLetterEvent(event.event_id);
        },
        (err) => {
            assert.ok(err.message.includes('Cannot replay'));
            return true;
        }
    );

    const saved = await AttendanceOutbox.findOne({ event_id: event.event_id });
    assert.equal(saved.status, 'dead_letter');
    assert.equal(saved.reconciliation_status, 'unresolvable');
});

test('Outbox: sensitive response data is sanitized in last_error and error_details', async () => {
    const originalPost = axios.post;
    axios.post = async () => {
        const err = new Error('Request failed with status code 400');
        err.response = {
            status: 400,
            data: {
                message: 'Invalid signature with secret=supersecret123',
                token: 'jwt-access-token-secret-xyz',
                details: {
                    apiKey: 'sensitive-api-key-999',
                    user: 'admin',
                },
            },
        };
        throw err;
    };

    try {
        const event = await enqueueAttendanceEvent({
            employee_id: 'EMP-OUTBOX-SENSITIVE',
            check_in: new Date(),
        });

        await processOutboxBatch();

        const saved = await AttendanceOutbox.findOne({ event_id: event.event_id });
        assert.equal(saved.status, 'failed');
        assert.ok(!saved.last_error.includes('supersecret123'), 'Secret must be redacted');
        assert.equal(saved.error_details.token, '[REDACTED]', 'Token must be redacted');
    } finally {
        axios.post = originalPost;
    }
});

test('Outbox keeps a 200 response without a positive HRMS receipt retryable', async t => {
    const original = axios.post;
    t.after(() => { axios.post = original; });
    const event = await enqueueAttendanceEvent({ employee_id: 'EMP-ACK', check_in: new Date() });
    axios.post = async () => ({ status: 200, data: { success: false } });
    assert.deepEqual(await processOutboxBatch(), { processed: 0, errors: 1 });
    const failed = await AttendanceOutbox.findById(event._id);
    assert.equal(failed.status, 'failed');
    failed.next_retry_at = new Date(0);
    await failed.save();
    axios.post = async (_, body) => {
        assert.equal(body.event_id, event.event_id);
        return { status: 200, data: { success: true, idempotent: true } };
    };
    assert.equal((await processOutboxBatch()).processed, 1);
});

test('HTTP 429 pauses the queue without spending delivery retries and preserves event identity', async t => {
    const event = await enqueueAttendanceEvent({ employee_id: 'EMP-THROTTLED', check_in: new Date() });
    await AttendanceOutbox.updateOne({ _id: event._id }, { retry_count: 4, next_retry_at: new Date(0) });
    await enqueueAttendanceEvent({ employee_id: 'EMP-WAITING', check_in: new Date() });
    const sent = [];
    t.mock.method(axios, 'post', async (_, body) => {
        sent.push(body.event_id);
        if (sent.length === 1) throw Object.assign(new Error('Busy'), {
            response: { status: 429, headers: { 'retry-after': '23' } },
        });
        return { status: 200, data: { success: true } };
    });
    const now = Date.now();
    assert.deepEqual(await processOutboxBatch(), { processed: 0, errors: 1 });
    const waiting = await AttendanceOutbox.findById(event._id);
    assert.equal(waiting.status, 'failed');
    assert.equal(waiting.retry_count, 4);
    assert.ok(+waiting.next_retry_at >= now + 23000 && +waiting.next_retry_at < Date.now() + 24000);
    await enqueueAttendanceEvent({ employee_id: 'EMP-NEW', check_in: new Date() });
    assert.deepEqual(await processOutboxBatch(), { processed: 0, errors: 0 });
    assert.deepEqual(sent, [event.event_id]);
    await AttendanceOutbox.updateOne({ _id: event._id }, { next_retry_at: new Date(0) });
    assert.deepEqual(await processOutboxBatch(), { processed: 3, errors: 0 });
    assert.equal(sent[1], event.event_id);
    const completed = await AttendanceOutbox.findById(event._id);
    assert.equal(completed.status, 'completed');
    assert.equal(completed.error_details, null);
    assert.equal(completed.rate_limited, undefined);
});

test('Repeated 429 respects HTTP dates and uses a safe delay for absent or malformed Retry-After', async t => {
    const event = await enqueueAttendanceEvent({ employee_id: 'EMP-REPEAT', check_in: new Date() });
    const date = new Date(Date.now() + 120000).toUTCString();
    const values = [date, undefined, 'bad', '-2', '0', '9999999'];
    t.mock.method(axios, 'post', async () => {
        throw Object.assign(new Error('Busy'), { response: { status: 429, headers: { 'Retry-After': values.shift() } } });
    });
    for (const seconds of [null, 60, 60, 60, 1, 3600]) {
        await AttendanceOutbox.updateOne({ _id: event._id }, { next_retry_at: new Date(0) });
        const start = Date.now();
        assert.equal((await processOutboxBatch()).errors, 1);
        const saved = await AttendanceOutbox.findById(event._id);
        const due = +saved.next_retry_at;
        assert.ok(due >= (seconds ? start + seconds * 1000 : Date.parse(date)));
        assert.ok(due < (seconds ? Date.now() + seconds * 1000 : Date.parse(date)) + 1000);
        assert.equal(saved.status, 'failed');
        assert.equal(saved.retry_count, 0);
    }
});

test('A delivery conflicting with a human decision goes to reconciliation immediately', async t => {
    const original = axios.post;
    t.after(() => { axios.post = original; });
    const event = await enqueueAttendanceEvent({ employee_id: 'EMP-CONFLICT', check_in: new Date() });
    axios.post = async () => {
        throw Object.assign(new Error('Review conflict'), {
            response: { status: 409, data: { details: { code: 'REVIEWED_ATTENDANCE_CONFLICT' } } },
        });
    };
    assert.equal((await processOutboxBatch()).errors, 1);
    const failed = await AttendanceOutbox.findById(event._id);
    assert.equal(failed.status, 'dead_letter');
    assert.equal(failed.event_id, event.event_id);
    assert.match(failed.reconciliation_reason, /reviewed attendance/);
});
