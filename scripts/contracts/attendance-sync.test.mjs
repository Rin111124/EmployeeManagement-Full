import test from 'node:test';
import assert from 'node:assert/strict';
import { randomBytes, randomUUID } from 'node:crypto';
import { once } from 'node:events';
import { createRequire } from 'node:module';
import { setTimeout as delay } from 'node:timers/promises';
import { createOfflineQueue } from '../../attendance/mobile-app/src/services/queueStorage.mjs';
import { attendanceSummary, loadPayslips } from '../../attendance/employee-mobile-app/src/utils/employeeRecords.mjs';

const hr = createRequire(new URL('../../packages/backend/package.json', import.meta.url));
const edge = createRequire(new URL('../../attendance/attendance-service/package.json', import.meta.url));
const secret = () => randomBytes(32).toString('hex');

// Both services have their own database and use the normal signed HTTP delivery path.
test('assigned shift, offline replay, review, recalculation and employee payslip agree', async t => {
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
        NODE_ENV: 'test', MONGODB_URI: mongo.getUri('hr_test'), NO_PROXY: '127.0.0.1,localhost',
        JWT_ACCESS_SECRET: secret(), JWT_REFRESH_SECRET: secret(), APP_ENCRYPTION_KEY: secret(),
        SYNC_SECRET: secret(), REQUIRE_SYNC_SIGNATURE: 'true', CHATBOT_PROVIDER: 'offline',
        REDIS_URL: 'redis://127.0.0.1:1', AI_SERVICE_URL: 'http://127.0.0.1:1',
        ATTENDANCE_SERVICE_URL: 'http://127.0.0.1:1/api', SENTRY_DSN: '',
    });
    await hrDb.connect(process.env.MONGODB_URI);
    server = hr('./app').listen(0, '127.0.0.1');
    await once(server, 'listening');
    process.env.ADMIN_URL = 'http://127.0.0.1:' + server.address().port + '/api/v1';
    await edgeDb.connect(mongo.getUri('edge_test'));
    const kiosk = edge('supertest')(edge('./src/app'));
    const { Employee, User, Shift, ShiftAssignment, Contract, Attendance, InboxEvent } = hr('./models');
    const Outbox = edge('./src/models/AttendanceOutbox');
    const { enqueueAttendanceEvent, processOutboxBatch } = edge('./src/services/outbox.service');
    const employee = await Employee.create({
        employee_code: 'TEST01', full_name: 'Test Employee', gender: 'Female',
        hire_date: new Date('2025-01-01'), date_of_birth: new Date('1990-04-07'),
    });
    const employee_id = employee._id;
    const account = await User.create({
        employee_id, username: 'employee01', password_hash: secret(), roles: ['Employee'], is_active: true,
    });
    const token = hr('jsonwebtoken').sign({ sub: String(account._id), type: 'access' },
        process.env.JWT_ACCESS_SECRET, { expiresIn: '1m' });
    const get = async (url, params) => {
        const result = await hr('supertest')(server).get('/api/v1/' + url).query(params)
            .set('Authorization', 'Bearer ' + token).expect(200);
        return result.body;
    };
    const payslips = () => loadPayslips({ getPayroll: params => get('payroll', params) }, String(employee_id));
    const employeeHistory = async () => {
        const result = await get('attendance/history', { employee_id: String(employee_id),
            from: '2026-01-01', to: '2026-01-31', limit: 100 });
        assert.equal(result.data.items.length, 1);
        return attendanceSummary(result.data.items[0]);
    };
    await Contract.create({ employee_id, type: 'Full-time', status: 'Approved',
        start_date: new Date('2025-01-01'), base_salary: 17600000, allowances: [] });
    const assigned = await Shift.create({
        shift_name: 'Day shift', start_time: '08:00', end_time: '17:00', standard_hours: 8, break_mins: 60,
    });
    await ShiftAssignment.create({ employee_id, shift_id: assigned._id, work_date: new Date('2026-01-06') });
    const embedding = Array.from({ length: 512 }, (_, i) => Number(i === 0));
    await edge('./src/models/LocalEmployee').create({
        employee_id: String(employee._id), full_name: employee.full_name, face_embedding: embedding,
    });
    const storage = new Map();
    const queue = createOfflineQueue({
        storage: {
            getItem: key => storage.get(key), setItem: (key, value) => storage.set(key, value),
            removeItem: key => storage.delete(key),
        },
        encrypt: () => 'mock-vector', decrypt: () => embedding, randomUUID,
    });
    const entry = '2026-01-06T01:00:00.000Z';
    const exit = '2026-01-06T10:00:00.000Z';
    for (const capturedAt of [entry, exit]) {
        await queue.enqueue({ embedding, deviceId: 'TEST', capturedAt });
    }
    const receipts = [];
    const api = {
        async recognizeAndCheck(vector, device_id, params) {
            const { body } = await kiosk.post('/api/attendance/recognize')
                .send({ embedding: vector, device_id, ...params }).expect(200);
            receipts.push(body.duplicate ? 'duplicate' : body.action);
            if (receipts.length === 1) throw new Error('Lost receipt');
            return body;
        },
    };
    const first = await queue.flushQueue(api);
    assert.equal(first.error, 'Lost receipt');
    assert.equal(first.remaining, 2);
    assert.equal((await queue.flushQueue(api)).synced, 2);
    assert.deepEqual(receipts, ['check-in', 'duplicate', 'check-out']);

    // The core service acknowledges local storage before its outbox finishes delivery.
    const deadline = Date.now() + 8000;
    while (Date.now() < deadline && await Outbox.exists({ status: { $in: ['pending', 'processing'] } })) {
        await delay(40);
    }
    const events = await Outbox.find().lean();
    assert.deepEqual(events.map(event => event.status), ['completed', 'completed'],
        JSON.stringify(events.map(event => event.last_error)));
    assert.equal(await Attendance.countDocuments(), 1);
    const shift = await Attendance.findOne();
    assert.equal(String(shift.shift_id), String(assigned._id));
    assert.equal(shift.check_in.toISOString(), entry);
    assert.equal(shift.check_out.toISOString(), exit);
    assert.equal(shift.is_offline, true);
    assert.equal(shift.status, 'CheckedOut');
    assert.equal(shift.review_status, 'pending_review');

    const reviewer = { _id: new hrDb.Types.ObjectId(), roles: ['HR'] };
    const payroll = hr('./services/payroll.service');
    const calculate = () => payroll.generatePayroll({ employee_id, month: 1, year: 2026,
        standard_month_hours: 176, include_statutory_deductions: false }, reviewer._id);
    const draft = await calculate();
    const finalize = () => payroll.finalizePayroll(draft._id, reviewer._id);
    assert.equal(draft.total_work_hours, 0);
    assert.equal((await employeeHistory()).confirmed, false);
    assert.deepEqual(await payslips(), []);
    await assert.rejects(finalize(), { statusCode: 409 });
    const reviewed = await hr('./services/attendance.service').reviewAttendance(
        shift._id, { decision: 'approved' }, reviewer._id, reviewer);
    assert.equal(reviewed.worked_hours, 8);
    assert.equal((await employeeHistory()).hours, 8);
    await assert.rejects(finalize(), { statusCode: 409 });
    const recalculated = await calculate();
    assert.equal(recalculated.net_salary, 800000);
    assert.deepEqual(await payslips(), []);
    const finalized = await finalize();
    assert.equal(finalized.status, 'Finalized');
    await Outbox.updateMany({}, { $set: { status: 'failed', next_retry_at: new Date() } });
    assert.deepEqual(await processOutboxBatch(), { processed: 2, errors: 0 });
    assert.equal(await InboxEvent.countDocuments(), 2);

    const conflict = await enqueueAttendanceEvent({
        employee_id: String(employee._id), check_in: entry, check_out: '2026-01-06T11:00:00Z',
    });
    assert.deepEqual(await processOutboxBatch(), { processed: 0, errors: 1 });
    assert.equal((await Outbox.findById(conflict._id)).status, 'dead_letter');
    const final = await Attendance.findById(shift._id);
    assert.equal(final.review_status, 'approved');
    assert.equal(final.check_out.toISOString(), exit);
    assert.equal(final.worked_hours, reviewed.worked_hours);
    assert.equal(await InboxEvent.countDocuments(), 2);
    const slips = await payslips();
    assert.equal(slips.length, 1);
    assert.equal(slips[0]._id, String(finalized._id));
    assert.equal(slips[0].workHours, 8);
    assert.equal(slips[0].net, 800000);
    assert.equal(slips[0].net, finalized.net_salary);
    assert.equal(slips[0].gross - slips[0].deduction, slips[0].net);
});
