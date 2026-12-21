import test from 'node:test';
import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { once } from 'node:events';
import { createRequire } from 'node:module';

const hr = createRequire(new URL('../../packages/backend/package.json', import.meta.url));
const edge = createRequire(new URL('../../attendance/attendance-service/package.json', import.meta.url));
const secret = () => randomBytes(32).toString('hex');

test('HRMS 429 defers signed deliveries across worker restarts, then completes each event once', async t => {
    const mongo = await hr('mongodb-memory-server').MongoMemoryServer.create();
    const hrDb = hr('mongoose');
    const edgeDb = edge('mongoose');
    let server;
    t.after(async () => {
        if (server?.listening) await new Promise(resolve => server.close(resolve));
        await Promise.all([hrDb.disconnect(), edgeDb.disconnect()]);
        await mongo.stop();
    });
    Object.assign(process.env, {
        NODE_ENV: 'test', MONGODB_URI: mongo.getUri('hr_throttle'), NO_PROXY: '127.0.0.1,localhost',
        JWT_ACCESS_SECRET: secret(), JWT_REFRESH_SECRET: secret(), APP_ENCRYPTION_KEY: secret(),
        SYNC_SECRET: secret(), REQUIRE_SYNC_SIGNATURE: 'true', SYNC_RATE_LIMIT_MAX: '2',
        REDIS_URL: 'redis://127.0.0.1:1', AI_SERVICE_URL: 'http://127.0.0.1:1',
        ATTENDANCE_SERVICE_URL: 'http://127.0.0.1:1/api', SENTRY_DSN: '', CHATBOT_PROVIDER: 'offline',
    });
    await hrDb.connect(process.env.MONGODB_URI);
    server = hr('./app').listen(0, '127.0.0.1');
    await once(server, 'listening');
    process.env.ADMIN_URL = 'http://127.0.0.1:' + server.address().port + '/api/v1';
    await edgeDb.connect(mongo.getUri('edge_throttle'));
    const { Employee, Attendance, InboxEvent } = hr('./models');
    const employee = await Employee.create({
        employee_code: 'LIMIT01', full_name: 'Test Employee', gender: 'Female',
        hire_date: new Date('2024-01-01'), date_of_birth: new Date('1990-04-07'),
    });
    const Outbox = edge('./src/models/AttendanceOutbox');
    const worker = edge('./src/services/outbox.service');
    const ids = [];
    for (let day = 1; day <= 4; day++) {
        const event = await worker.enqueueAttendanceEvent({
            employee_id: String(employee._id), check_in: new Date(Date.UTC(2025, 0, day, 1)),
            check_out: new Date(Date.UTC(2025, 0, day, 10)),
        });
        ids.push(event.event_id);
    }

    assert.deepEqual(await worker.processOutboxBatch(), { processed: 2, errors: 1 });
    assert.equal(await Outbox.countDocuments({ status: 'pending' }), 1);
    const blocked = await Outbox.findOne({ rate_limited: true });
    assert.equal(blocked.error_details.status, 429);
    assert.equal(blocked.retry_count, 0);
    assert.ok(blocked.next_retry_at > new Date());
    assert.equal(await InboxEvent.countDocuments(), 2);
    await hr('supertest')(server).get('/api/v1/ping').expect('RateLimit-Remaining', '299').expect(200);

    // Reload the worker without its in-process state. Advance the two clocks
    // explicitly instead of making CI sleep for the entire one-minute window.
    delete edge.cache[edge.resolve('./src/services/outbox.service')];
    const restarted = edge('./src/services/outbox.service');
    assert.deepEqual(await restarted.processOutboxBatch(), { processed: 0, errors: 0 });
    await hr('./middlewares/rateLimit.middleware').attendanceSyncLimiter.resetKey('127.0.0.1');
    await Outbox.updateOne({ _id: blocked._id }, { next_retry_at: new Date(0) });
    assert.deepEqual(await restarted.processOutboxBatch(), { processed: 2, errors: 0 });
    assert.equal(await Outbox.countDocuments({ status: 'completed' }), 4);
    assert.deepEqual((await InboxEvent.distinct('event_id')).sort(), ids.sort());
    assert.equal(await Attendance.countDocuments(), 4);
});
