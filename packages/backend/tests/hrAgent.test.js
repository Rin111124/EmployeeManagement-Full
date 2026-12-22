'use strict';

process.env.NODE_ENV = 'test';
process.env.JWT_SECRET = 'agent-test-secret';
process.env.SYNC_SECRET = 'test-sync-secret-at-least-32-chars';
process.env.BACKUP_ENCRYPTION_KEY = 'b'.repeat(64);
process.env.CHATBOT_PROVIDER = 'offline';
process.env.CHATBOT_RATE_LIMIT_MAX = '200';

const test = require('node:test');
const assert = require('node:assert/strict');
const mongoose = require('mongoose');
const { MongoMemoryServer } = require('mongodb-memory-server');
const request = require('supertest');
const jwt = require('jsonwebtoken');
const axios = require('axios');
const app = require('../app');
const env = require('../config/env');
const { Employee, User, Attendance, Overtime, LeaveRequest, AttendanceDispute, Grievance } = require('../models');
const { buildForm } = require('../services/hrAgent/forms');
const { comparisonPeriods } = require('../services/hrAgent/reportPeriods');
const { startOfDay } = require('../utils/date');

let db, me, other;
async function employee(name, roles = ['Employee']) {
    const person = await Employee.create({
        employee_code: name, full_name: name, gender: 'Female',
        hire_date: new Date('2020-01-01'), date_of_birth: new Date('1995-05-15'),
    });
    const user = await User.create({
        username: name.toLowerCase(), password_hash: 'test-account', employee_id: person._id, roles,
    });
    const token = jwt.sign({ sub: String(user._id), roles: user.roles, type: 'access' }, env.jwtSecret, { expiresIn: '1h' });
    return { token, id: person._id, userId: user._id };
}

test.before(async () => {
    db = await MongoMemoryServer.create();
    await mongoose.connect(db.getUri());
    me = await employee('AGENT01');
    other = await employee('AGENT02');
});

test.after(async () => {
    await mongoose.disconnect();
    await db?.stop();
});

function post(route, body, who = me) {
    return request(app).post('/api/v1/chatbot/' + route).set('Authorization', 'Bearer ' + who.token).send(body);
}

async function ask(session_id, question, who) {
    const response = await post('ask', { session_id, question }, who).expect(200);
    return response.body.data;
}

function confirm(draft, who) {
    return post('action/confirm', { confirmation_token: draft.confirmation_token }, who);
}

test('Vietnam calendar dates, ranges, half days and ambiguous input', () => {
    const today = startOfDay(new Date('2026-12-19T17:10:00Z'));
    const draft = q => buildForm(q, null, today);
    const one = draft('Xin nghỉ phép hôm nay vì việc gia đình').form.payload;
    assert.equal(one.type, 'Annual');
    assert.equal(one.start_date, '2026-12-20');
    assert.equal(one.total_days, 1);
    const range = draft('Tôi muốn nghỉ ốm từ 15/11/2026 đến 16/11/2026 vì cảm cúm').form.payload;
    assert.equal(range.type, 'Sick');
    assert.equal(range.end_date, '2026-11-16');
    assert.equal(range.total_days, 2);
    assert.equal(draft('Xin nghỉ phép buổi sáng thứ hai tuần sau vì đi khám').form.payload.start_date, '2026-12-21');
    for (const q of [
        'Xin nghỉ phép ngày 31/02/2027 vì về quê',
        'Xin nghỉ phép 3 ngày từ ngày mai vì về quê',
        'Xin nghỉ phép từ 21/12 đến 19/12 vì về quê',
        'Đăng ký tăng ca ngày mai vì giao ca',
        'Đăng ký tăng ca -2 giờ ngày mai vì giao ca',
        'Đăng ký tăng ca 25 giờ ngày mai vì giao ca',
    ]) assert.ok(draft(q).message, q);
});

test('SSE starts a form, /ask completes and edits it, only the latest version can be submitted', async () => {
    const session_id = 'web-1';
    const stream = await post('stream', { session_id, question: 'Tôi muốn xin nghỉ phép' }).expect(200);
    const result = JSON.parse(stream.text.match(/event: done\ndata: (.+)/)[1]);
    assert.ok(result.data.missingInfo);
    const first = (await ask(session_id, 'Ngày mai, vì việc gia đình')).data.actionDraft;
    assert.equal(first.payload.total_days, 1);
    assert.equal(first.payload.reason, 'việc gia đình');
    assert.equal(jwt.decode(first.confirmation_token).payload, undefined);
    const saved = await mongoose.model('HrAgentSession').findOne({ draft_id: jwt.decode(first.confirmation_token).jti }).select('+form');
    assert.ok(saved.form && !saved.form.includes('gia đình'));
    const updated = (await ask(session_id, 'Đổi sang buổi sáng ngày kia')).data.actionDraft;
    assert.equal(updated.payload.total_days, 0.5);
    assert.equal(updated.payload.reason, first.payload.reason);
    await confirm(first).expect(409);
    await confirm(updated, other).expect(403);
    assert.equal(await LeaveRequest.countDocuments(), 0);
    await confirm(updated).expect(200);
    const row = await LeaveRequest.findOne({ employee_id: me.id });
    assert.equal(row.status, 'Pending');
    assert.equal(row.leave_period, 'morning');
    assert.equal(row.total_days, 0.5);
    assert.equal(row.start_date.toISOString().slice(0, 10), updated.payload.start_date);
});

test('Sessions are isolated by account and conversation, and support cancellation and expiry', async () => {
    await post('ask', { question: 'Xin nghỉ phép', session_id: { bad: 1 } }).expect(400);
    const first = await ask('one', 'Đăng ký tăng ca ngày mai');
    assert.match(first.answer, /bao nhiêu giờ/);
    assert.equal((await ask('two', '2 giờ vì kiểm kê')).data.actionDraft, undefined);
    assert.equal((await ask('one', '2 giờ vì kiểm kê', other)).data.actionDraft, undefined);
    const draft = (await ask('one', '1,5 giờ vì kiểm kê')).data.actionDraft;
    assert.equal(draft.payload.hours, 1.5);
    assert.ok((await ask('one', 'Hủy bản nháp')).data.cancelled);
    await confirm(draft).expect(409);
    const expired = (await ask('two', 'Đăng ký tăng ca ngày mai 2 giờ vì kiểm kê')).data.actionDraft;
    await mongoose.model('HrAgentSession').updateOne({ draft_id: jwt.decode(expired.confirmation_token).jti },
        { expires_at: new Date(Date.now() - 1000) });
    await confirm(expired).expect(409);
    assert.equal(await Overtime.countDocuments(), 0);
});

test('Two simultaneous confirmations submit a single pending request', async () => {
    const draft = (await ask('race', 'Đăng ký tăng ca ngày mai 2 giờ vì kiểm kê')).data.actionDraft;
    const results = await Promise.all([confirm(draft), confirm(draft)]);
    assert.deepEqual(results.map(r => r.status).sort(), [200, 409]);
    assert.equal(await Overtime.countDocuments({ employee_id: me.id, status: 'Pending' }), 1);
});

test('A dispute and a grievance need confirmation and retain the details', async () => {
    const record = await Attendance.create({ employee_id: me.id, work_date: new Date('2025-01-15'), status: 'MissingCheckout' });
    const requestTime = await ask('ticket', 'Soạn đơn giải trình thiếu giờ ra ngày 15/01/2025 vì quên quẹt thẻ');
    assert.match(requestTime.answer, /đề xuất giờ ra/);
    assert.ok((await ask('ticket', '25:60')).data.missingInfo);
    const dispute = (await ask('ticket', '17:35')).data.actionDraft;
    assert.equal(await AttendanceDispute.countDocuments(), 0);
    await confirm(dispute).expect(200);
    const row = await AttendanceDispute.findOne();
    assert.equal(row.dispute_type, 'missing_check_out');
    assert.equal(String(row.attendance_id), String(record._id));
    assert.equal(row.proposed_check_out.toISOString(), '2025-01-15T10:35:00.000Z');
    const duplicate = await ask('ticket', 'Soạn đơn giải trình thiếu giờ ra ngày 15/01/2025 lúc 17:35 vì quên chấm');
    await confirm(duplicate.data.actionDraft).expect(409);
    assert.equal(await AttendanceDispute.countDocuments(), 1);
    const feedback = (await ask('ticket', 'Tạo đơn kiến nghị về bãi xe vì thiếu chỗ')).data.actionDraft;
    assert.equal(await Grievance.countDocuments(), 0);
    await confirm(feedback).expect(200);
    assert.equal((await Grievance.findOne()).content, 'thiếu chỗ');
});

test('A multi-tool report only uses the signed-in employee and retains tools on the next turn', async () => {
    const day = new Date('2025-02-15');
    for (const employee_id of [me.id, other.id]) {
        await Attendance.create({ employee_id, work_date: day, status: 'CheckedOut', review_status: 'verified', worked_hours: 8 });
        await LeaveRequest.create({ employee_id, start_date: day, end_date: day, total_days: 1, type: 'Annual', status: 'Approved', reason: 'private' });
        await Overtime.create({ employee_id, work_date: day, type: 'Normal', hours: 3, status: 'Approved' });
    }
    await Attendance.create({ employee_id: me.id, work_date: new Date('2025-02-16'), status: 'MissingCheckout' });
    const report = await ask('report', 'Tổng hợp công, phép và tăng ca của tôi tháng 2/2025');
    assert.equal(report.intent, 'personal_report');
    assert.deepEqual(report.data.agent.tools, ['my_attendance', 'my_leave', 'my_overtime']);
    const [attendance, leave, overtime] = report.data.items;
    assert.equal(attendance.days, 1);
    assert.equal(attendance.hours, 8);
    assert.equal(leave.approved, 1);
    assert.equal(overtime.approved, 3);
    assert.match(report.answer, /16\/02\/2025/);
    assert.ok(!JSON.stringify(report).includes('private'));
    assert.deepEqual(report.data.suggestions, ['Soạn đơn giải trình thiếu giờ ra ngày 16/02/2025']);
    const prompt = await ask('follow', report.data.suggestions[0]);
    assert.match(prompt.answer, /đề xuất giờ ra/);
    const dispute = await ask('follow', '17:30 vì quên quẹt thẻ');
    assert.equal(dispute.data.actionDraft.payload.work_date, '2025-02-16');
    assert.equal(dispute.data.actionDraft.payload.dispute_type, 'missing_check_out');
    await ask('follow', 'Tôi còn bao nhiêu ngày phép năm?');
    await confirm(dispute.data.actionDraft).expect(409);
    const next = await ask('report', 'Còn tháng trước?');
    assert.deepEqual(next.data.agent.tools, report.data.agent.tools);
    assert.equal(next.data.period.month, startOfDay().getUTCMonth() || 12);
    assert.equal((await ask('report', 'Kiểm tra công của tôi tháng 13')).data.isInvalidDate, true);
});

test('personal comparisons use matched days and validate the requested months', () => {
    const partial = comparisonPeriods('thang nay voi thang truoc', null, new Date('2024-03-31'));
    assert.equal(partial.throughDay, 29);
    assert.equal(partial.range.end.toISOString(), '2024-03-29T23:59:59.999Z');
    assert.equal(partial.baseline.end.toISOString(), '2024-02-29T23:59:59.999Z');
    const complete = comparisonPeriods('thang 1/2025 voi thang 12/2024', null, new Date('2025-02-02'));
    assert.equal(complete.throughDay, null);
    assert.equal(complete.baseline.start.toISOString(), '2024-12-01T00:00:00.000Z');
    assert.deepEqual(comparisonPeriods('thang 1/2025 voi thang truoc').reference, complete.reference);
    assert.deepEqual(comparisonPeriods('thang 1/2025 voi 12/2024').reference, complete.reference);
    assert.deepEqual(comparisonPeriods('01/2025 voi 12/2024').period, complete.period);
    for (const text of ['thang 13/2024', 'thang 3/2024 voi thang 3/2024', 'thang 1/2030',
        'thang 1/2024 voi thang 2/2024 va thang 3/2024', 'thang 2/24']) {
        assert.ok(comparisonPeriods(text, null, new Date('2025-02-02')).error, text);
    }
});

test('personal report follow-ups compare the session month, reread only owned data and work over SSE', async () => {
    const person = await employee('COMPARE');
    const first = await ask('comparison', 'Tổng hợp cá nhân của tôi tháng 1/2025', person);
    assert.deepEqual(first.data.suggestions, ['So sánh với tháng trước']);
    const dec = new Date('2024-12-31');
    const jan = new Date('2025-01-01');
    await Attendance.create({ employee_id: person.id, work_date: jan, status: 'CheckedOut',
        review_status: 'approved', worked_hours: 7.25, late_minutes: 12 });
    await Attendance.create({ employee_id: person.id, work_date: dec, status: 'CheckedOut',
        review_status: 'rejected', worked_hours: 11 });
    await LeaveRequest.create({ employee_id: person.id, start_date: dec, end_date: jan, total_days: 2,
        type: 'Annual', status: 'Approved', reason: 'sensitive reason' });
    await Overtime.create({ employee_id: person.id, work_date: dec, type: 'Weekday', hours: 2.5, status: 'Approved' });
    await Overtime.create({ employee_id: other.id, work_date: jan, type: 'Weekday', hours: 5, status: 'Approved' });
    const stream = await post('stream', { session_id: 'comparison', question: first.data.suggestions[0] }, person).expect(200);
    const report = JSON.parse(stream.text.match(/event: done\ndata: (.+)/)[1]);
    assert.equal(report.intent, 'personal_report');
    assert.deepEqual(report.data.period, { month: 1, year: 2025 });
    assert.deepEqual(report.data.comparison.reference, { month: 12, year: 2024 });
    assert.deepEqual(report.data.comparison.deltas, {
        my_attendance: { days: 1, hours: 7.25, late: 1, pending: 0 },
        my_leave: { approved: 0, pending: 0 },
        my_overtime: { approved: -2.5, pending: 0 },
    });
    assert.match(report.answer, /giảm 2.5/);
    assert.ok(!stream.text.includes('sensitive reason'));
    const narrowed = await ask('comparison', 'Còn tăng ca thì sao?', person);
    assert.deepEqual(narrowed.data.agent.tools, ['my_overtime']);
    assert.deepEqual(narrowed.data.period, report.data.period);
    const pair = await ask('comparison', 'So sánh 01/2025 với 12/2024', person);
    assert.deepEqual(pair.data.comparison.deltas, { my_overtime: { approved: -2.5, pending: 0 } });
    const direct = await ask('direct', 'So sánh công, phép và tăng ca của tôi tháng 1/2025 với tháng 12/2024', person);
    assert.deepEqual(direct.data.comparison.deltas, report.data.comparison.deltas);
    const follow = await ask('direct', 'Tôi cần xử lý gì?', person);
    assert.deepEqual(follow.data.period, report.data.period);
    const current = await ask('current', 'So sánh công, phép và tăng ca của tôi tháng này với tháng trước', person);
    assert.deepEqual(current.data.agent.tools, ['my_attendance', 'my_leave', 'my_overtime']);
    assert.ok(current.data.comparison.through_day > 0);
    assert.match(current.answer, /của mỗi tháng/);
    const prompt = await ask('change-topic', 'Tôi muốn xin nghỉ phép', person);
    assert.equal(prompt.intent, 'action_draft');
    const change = await ask('change-topic', 'So sánh công của tôi tháng 1/2025 với tháng 12/2024', person);
    assert.deepEqual(change.data.agent.tools, ['my_attendance']);
    assert.equal(change.data.actionDraft, undefined);
    assert.equal((await ask('direct', 'So sánh công của tôi tháng 13/2025 với tháng 12/2024', person)).data.isInvalidDate, true);
    assert.notEqual((await ask('comparison', 'So sánh với tháng trước', other)).intent, 'personal_report');
    assert.notEqual((await ask('other-session', 'So sánh với tháng trước', person)).intent, 'personal_report');
    const sessions = mongoose.model('HrAgentSession');
    await sessions.updateOne({ _id: new RegExp('^' + person.userId + ':.*:comparison$') },
        { $set: { expires_at: new Date(0) } });
    assert.notEqual((await ask('comparison', 'So sánh với tháng trước', person)).intent, 'personal_report');
});

test('review suggestions exclude dates awaiting my dispute and never submit a request', async () => {
    const person = await employee('REVIEW');
    const dates = ['2025-04-09', '2025-04-10'].map(day => new Date(day));
    for (const work_date of dates) await Attendance.create({ employee_id: person.id, work_date, status: 'MissingCheckout' });
    for (const [employee_id, work_date] of [[person.id, dates[0]], [other.id, dates[1]]]) {
        await AttendanceDispute.create({ employee_id, work_date, status: 'Pending', reason: 'private explanation' });
    }
    const before = await AttendanceDispute.countDocuments();
    const review = await ask('review', 'Tôi cần xử lý gì tháng 4/2025?', person);
    assert.equal(review.intent, 'personal_report');
    assert.deepEqual(review.data.items[0].awaiting_dispute, ['2025-04-09']);
    assert.deepEqual(review.data.suggestions, ['Soạn đơn giải trình thiếu giờ ra ngày 10/04/2025']);
    assert.match(review.answer, /chờ duyệt ngày 09\/04\/2025/);
    assert.ok(!JSON.stringify(review).includes('private explanation'));
    const detail = await ask('review', 'Ngày nào thiếu giờ ra?', person);
    assert.deepEqual(detail.data.agent.tools, ['my_attendance']);
    assert.deepEqual(detail.data.suggestions, review.data.suggestions);
    await ask('review', review.data.suggestions[0], person);
    const draft = await ask('review', '17:30 vì quên quẹt thẻ', person);
    assert.equal(draft.data.actionDraft.payload.work_date, '2025-04-10');
    assert.equal(await AttendanceDispute.countDocuments(), before);
    await AttendanceDispute.create({ employee_id: person.id, work_date: dates[1], status: 'Pending', reason: 'handled' });
    const waiting = await ask('review', 'Tôi cần xử lý gì tháng 4/2025?', person);
    assert.deepEqual(waiting.data.suggestions, ['So sánh với tháng trước']);
    assert.deepEqual(waiting.data.items[0].awaiting_dispute, ['2025-04-09', '2025-04-10']);
});

test('Asking about a policy does not draft a request or send a pending one', async () => {
    const result = await ask('policy', 'Tôi muốn xin nghỉ phép thì thủ tục thế nào?');
    assert.equal(result.intent, 'policy_query');
    assert.equal(result.data.actionDraft, undefined);
    const half = await ask('policy', 'Xin nghỉ phép nửa ngày vào ngày mai');
    assert.match(half.answer, /sáng hay buổi chiều/);
    const stillMissing = await ask('policy', 'Vì việc gia đình');
    assert.ok(stillMissing.data.missingInfo);
    const ready = await ask('policy', 'Chiều');
    assert.equal(ready.data.actionDraft.payload.leave_period, 'afternoon');
    const response = await ask('policy', 'Xác nhận gửi đơn');
    assert.equal(response.data.actionDraft, undefined);
    await confirm(ready.data.actionDraft).expect(409);
});

test('Ollama preloads only an enabled local model and sends no employee data', async t => {
    const { preloadOllama } = require('../services/chatbot.service');
    const previous = { chatbotProvider: env.chatbotProvider, ollamaHost: env.ollamaHost, ollamaPreload: env.ollamaPreload };
    t.after(() => Object.assign(env, previous));
    const postModel = t.mock.method(axios, 'post', async () => ({ data: { done: true } }));
    env.ollamaHost = 'http://127.0.0.1:11434/';
    env.ollamaPreload = true;
    env.chatbotProvider = 'offline';
    assert.equal(await preloadOllama(), false);
    env.chatbotProvider = 'ollama';
    env.ollamaPreload = false;
    assert.equal(await preloadOllama(), false);
    env.ollamaPreload = true;
    env.ollamaHost = 'https://example.org';
    assert.equal(await preloadOllama(), false);
    assert.equal(postModel.mock.callCount(), 0);
    env.ollamaHost = 'http://127.0.0.1:11434/';
    assert.equal(await preloadOllama(), true);
    const [url, body, options] = postModel.mock.calls[0].arguments;
    assert.equal(url, 'http://127.0.0.1:11434/api/generate');
    assert.deepEqual(body, { model: env.ollamaModel, prompt: '', stream: false, options: { num_gpu: env.ollamaNumGpu } });
    assert.equal(options.proxy, false);
    assert.equal(options.maxRedirects, 0);
    postModel.mock.mockImplementation(async () => ({ data: { done: false } }));
    await assert.rejects(preloadOllama(), /did not finish/);
});

test('clear monthly personal questions reach the correct read tool without a model request', async t => {
    const previous = { chatbotProvider: env.chatbotProvider, ollamaHost: env.ollamaHost };
    t.after(() => Object.assign(env, previous));
    env.chatbotProvider = 'ollama';
    env.ollamaHost = 'http://127.0.0.1:11434';
    const model = t.mock.method(axios, 'post', async () => { throw new Error('unexpected model request'); });
    for (const [question, tool] of [
        ['Tôi có bao nhiêu ngày công tháng trước?', 'my_attendance'],
        ['Em có bao nhiêu ngày công tháng này?', 'my_attendance'],
        ['Tôi có bao nhiêu đơn nghỉ phép trong tháng này?', 'my_leave'],
        ['Tôi đã đăng ký tăng ca bao nhiêu giờ tháng này?', 'my_overtime'],
    ]) {
        const report = await ask('monthly-' + tool, question);
        assert.equal(report.intent, 'personal_report');
        assert.equal(report.data.agent.planner, 'rules');
        assert.deepEqual(report.data.agent.tools, [tool]);
    }
    assert.equal(model.mock.callCount(), 0);
});

test('Ollama can select personal reads, any unsupported name or arguments invalidate the whole plan', async t => {
    const previous = { chatbotProvider: env.chatbotProvider, ollamaHost: env.ollamaHost };
    t.after(() => Object.assign(env, previous));
    env.chatbotProvider = 'ollama';
    env.ollamaHost = 'http://127.0.0.1:11434';
    let calls = [{ function: { name: 'my_attendance', arguments: {} } }];
    let sent;
    t.mock.method(axios, 'post', async (url, body) => {
        sent = { url, body };
        if (calls === null) throw new Error('Local model unavailable');
        return { data: { message: { tool_calls: calls } } };
    });
    const question = 'Tình hình quẹt thẻ của tôi tháng này ra sao?';
    const report = await ask('plan', question);
    assert.equal(report.data.agent.planner, 'ollama');
    assert.equal(sent.url, env.ollamaHost + '/api/chat');
    assert.equal(sent.body.messages.length, 2);
    assert.equal(sent.body.messages[1].content, question);
    assert.ok(!JSON.stringify(sent).includes(String(me.id)));
    assert.deepEqual(report.data.agent.tools, ['my_attendance']);
    for (const call of [
        { name: 'my_leave', arguments: { employee_id: String(other.id) } },
        { name: 'create_leave', arguments: {} },
        { name: 'constructor', arguments: {} },
    ]) {
        calls = [calls[0], { function: call }];
        const res = await ask('plan', question);
        assert.equal(res.intent, 'unclear');
        assert.equal(res.data.items, undefined);
        assert.equal(res.data.actionDraft, undefined);
    }
    calls = null;
    const fallback = await ask('plan', question);
    assert.equal(fallback.data.agent.planner, 'fallback');
    assert.equal(fallback.intent, 'unclear');
    const rules = await ask('plan', 'Tổng hợp công, phép và tăng ca của tôi tháng này');
    assert.equal(rules.intent, 'personal_report');
    assert.equal(rules.data.agent.planner, 'rules');
    sent = null;
    env.ollamaHost = 'https://example.org';
    const denied = await ask('plan', question);
    assert.equal(denied.intent, 'unclear');
    assert.equal(denied.data.agent.planner, 'rules');
    assert.equal(sent, null);
});

test('employee app and confirmed agent draft cannot pay the same weekday overtime twice', async () => {
    const person = await employee('OT-CHANNELS');
    const employee_id = person.id;
    const { Contract, Shift, ShiftAssignment } = require('../models');
    const payroll = require('../services/payroll.service');
    const hr = await employee('OT-REVIEWER', ['HR']);
    const work_date = '2026-01-06';
    const date = new Date(work_date);
    const submit = () => request(app).post('/api/v1/overtime/mine').set('Authorization', 'Bearer ' + person.token)
        .send({ work_date, type: 'Weekday', hours: 2, reason: '  BÀN  GIAO  ' });
    const question = 'Đăng ký tăng ca ngày 06/01/2026 2 giờ vì bàn giao';
    const draft = (await ask('ot-cross-channel', question, person)).data.actionDraft;
    assert.equal(draft.payload.type, 'Weekday');
    const appRequest = await submit().expect(201);
    const duplicate = await confirm(draft, person).expect(409);
    assert.equal(duplicate.body.details.code, 'DUPLICATE_OVERTIME');
    await request(app).post('/api/v1/overtime/' + appRequest.body.data._id + '/cancel')
        .set('Authorization', 'Bearer ' + person.token).expect(200);

    const next = (await ask('ot-after-cancellation', question, person)).data.actionDraft;
    await confirm(next, person).expect(200);
    await submit().expect(409);
    const pending = await Overtime.find({ employee_id, status: 'Pending' });
    assert.equal(pending.length, 1);
    await request(app).post('/api/v1/overtime/' + pending[0]._id + '/approve')
        .set('Authorization', 'Bearer ' + hr.token).send({}).expect(200);
    await submit().expect(409);

    await Contract.create({ employee_id, type: 'Full-time', status: 'Approved', start_date: new Date('2025-01-01'),
        base_salary: 17600000, allowances: [] });
    const shift = await Shift.create({ shift_name: 'OT test', start_time: '08:00', end_time: '17:00',
        standard_hours: 8, break_mins: 60 });
    await ShiftAssignment.create({ employee_id, shift_id: shift._id, work_date: date });
    // Four hours of actual OT ensure an accidental second approval would double the payout.
    await Attendance.create({ employee_id, work_date: date, check_in: new Date('2026-01-06T01:00Z'),
        check_out: new Date('2026-01-06T14:00Z'), worked_hours: 12, status: 'CheckedOut', review_status: 'verified' });
    const result = await payroll.generatePayroll({ employee_id, month: 1, year: 2026, standard_month_hours: 176,
        include_statutory_deductions: false, finalize: true }, hr.userId);
    assert.equal(result.status, 'Finalized');
    assert.equal(result.total_overtime_hours, 2);
    assert.equal(result.overtime_salary, 300000);
});
