'use strict';

process.env.NODE_ENV = 'test';
process.env.JWT_SECRET = 'hr-insights-secret';
process.env.CHATBOT_PROVIDER = 'offline';
process.env.CHATBOT_RATE_LIMIT_MAX = '200';
process.env.SYNC_SECRET = 'local-hr-tests-only-test-secret-long-enough';
process.env.BACKUP_ENCRYPTION_KEY = 'b'.repeat(64);

const test = require('node:test');
const assert = require('node:assert/strict');
const mongoose = require('mongoose');
const jwt = require('jsonwebtoken');
const request = require('supertest');
const { MongoMemoryServer } = require('mongodb-memory-server');
const app = require('../app');
const env = require('../config/env');
const { Attendance, Employee, User, Contract, Payroll, Overtime, LeaveRequest } = require('../models');
const { startOfDay } = require('../utils/date');

const api = '/api/v1/chatbot';
let db, hr, lead, staff, outside, unassigned;
async function account(name, department, role) {
    const employee = await Employee.create({
        employee_code: name, full_name: name, gender: 'Female', department,
        date_of_birth: new Date('1990-01-01'), hire_date: new Date('2025-01-15'),
    });
    const user = await User.create({
        username: name.toLowerCase(), employee_id: employee._id, password_hash: 'unused', roles: [role],
        two_factor_enabled: true,
    });
    return {
        id: employee._id,
        auth: 'Bearer ' + jwt.sign({ sub: String(user._id), type: 'access' }, env.jwtSecret, { expiresIn: '1h' }),
    };
}

test.before(async () => {
    db = await MongoMemoryServer.create();
    await mongoose.connect(db.getUri());
    hr = await account('Human', 'HR', 'HR');
    lead = await account('Lead', 'Sales', 'Manager');
    staff = await account('Staff', 'Sales', 'Employee');
    outside = await account('Elsewhere', 'IT', 'Employee');
    unassigned = await account('Unassigned', null, 'Manager');
});

test.after(async () => {
    await mongoose.disconnect();
    await db?.stop();
});

async function ask(user, question) {
    const res = await request(app).post(api + '/ask').set('Authorization', user.auth).send({ question }).expect(200);
    return res.body.data;
}

function preview(user, name, data, role = 'Employee', date = '2024-04-01') {
    return request(app).post(api + '/policies/preview').set('Authorization', user.auth)
        .field('document_name', 'Thử nghiệm').field('document_code', 'TEST-' + name)
        .field('version', '1.0').field('effective_date', date).field('allowed_roles', role)
        .field('department', 'Sales').attach('file', data, name);
}

function change(user, id, action) {
    return request(app).post(api + '/policies/' + id + '/' + action).set('Authorization', user.auth).send({});
}

test('Only published and effective documents can be cited, filtered by role and department before ranking', async () => {
    const data = Buffer.from('Mức hỗ trợ gửi xe đạp mỗi quý là 789000 đồng.');
    const question = 'Quy định hỗ trợ gửi xe đạp mỗi quý';
    await preview(staff, 'bike.txt', data).expect(403);
    const { body } = await preview(hr, 'bike.txt', data).expect(201);
    const id = body.data._id;
    assert.ok(!(await ask(staff, question)).answer.includes('789000'));
    await change(lead, id, 'publish').expect(403);
    await change(hr, id, 'publish').expect(200);
    await change(hr, id, 'publish').expect(409);
    const answer = await ask(staff, question);
    assert.equal(answer.data.citations[0].document_code, 'TEST-BIKE.TXT');
    assert.ok(answer.answer.includes('789000'));
    for (const user of [lead, outside, unassigned]) assert.ok(!JSON.stringify(await ask(user, question)).includes('789000'));
    await change(hr, id, 'archive').expect(200);
    assert.ok(!(await ask(staff, question)).answer.includes('789000'));
    const future = await preview(hr, 'future.txt', data, 'Employee', '2099-01-01').expect(201);
    await change(hr, future.body.data._id, 'publish').expect(200);
    assert.ok(!(await ask(staff, question)).answer.includes('789000'));
});

function samplePdf() {
    const text = 'BT /F1 14 Tf 50 700 Td (Parking subsidy for managers) Tj ET';
    const objects = [
        '<< /Type /Catalog /Pages 2 0 R >>',
        '<< /Type /Pages /Kids [3 0 R] /Count 1 >>',
        '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Contents 4 0 R /Resources << /Font << /F1 5 0 R >> >> >>',
        '<< /Length ' + text.length + ' >>\nstream\n' + text + '\nendstream',
        '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>',
    ];
    let pdf = '%PDF-1.4\n';
    const offsets = [];
    for (const object of objects) {
        offsets.push(String(pdf.length).padStart(10, '0') + ' 00000 n \n');
        pdf += offsets.length + ' 0 obj\n' + object + '\nendobj\n';
    }
    const start = pdf.length;
    pdf += 'xref\n0 6\n0000000000 65535 f \n' + offsets.join('');
    return Buffer.from(pdf + 'trailer\n<< /Root 1 0 R /Size 6 >>\nstartxref\n' + start + '\n%%EOF');
}

test('PDF and DOCX readers extract text in a worker and reject invalid uploads', async () => {
    // A zip fixture containing only word/document.xml with one paragraph.
    const word = Buffer.from('UEsDBBQAAAAIAKlilF3lijY3WwAAAHoAAAARAAAAd29yZC9kb2N1bWVudC54bWxFzUEOwBAUBNCriAvYizpDr0CpSOuTj6jbN18X3bzZTGbUkC4fPXlo7Ek3VDk23hHkyOi4VkPa7CZlIZBoejd4RQisdlujm+zMyJIBEzxWJahB4rIsvxXxv+kXUEsBAhQAFAAAAAgAqWKUXeWKNjdbAAAAegAAABEAAAAAAAAAAAAAAIABAAAAAHdvcmQvZG9jdW1lbnQueG1sUEsFBgAAAAABAAEAPwAAAIoAAAAAAA==', 'base64');
    for (const [file, bytes] of [['word.docx', word], ['guide.pdf', samplePdf()]]) {
        const res = await preview(hr, file, bytes, 'Manager').expect(201);
        assert.match(res.body.data.sections[0].content, /Parking subsidy/);
        if (file.endsWith('pdf')) assert.match(res.body.data.sections[0].section_title, /Trang 1/);
    }
    await preview(hr, 'bad.pdf', Buffer.from('invalid')).expect(422);
    await preview(hr, 'bad.docx', Buffer.from('invalid')).expect(422);
    await preview(hr, 'bad.csv', Buffer.from('invalid')).expect(400);
});

test('Management summaries use department scope, compare December to January and withhold payroll from managers', async () => {
    const question = 'Báo cáo quản trị tháng 1/2025';
    for (const employee_id of [staff.id, outside.id]) {
        const day = new Date('2025-01-05');
        await Attendance.create({ employee_id, work_date: day, status: 'MissingCheckout' });
        await Overtime.create({ employee_id, work_date: day, type: 'Normal', hours: 3, status: 'Approved' });
        await Payroll.create({ employee_id, month: 1, year: 2025, basic_salary: 1000, net_salary: 950,
            gross_salary: 1100, overtime_salary: 100, status: 'Finalized' });
    }
    const limited = await ask(lead, question);
    assert.equal(limited.intent, 'management_trends');
    assert.equal(limited.data.scope, 'Sales');
    assert.equal(limited.data.current.hires, 2);
    assert.equal(limited.data.previous.year, 2024);
    assert.equal(limited.data.previous.month, 12);
    assert.equal(limited.data.current.missing, 1);
    assert.equal(limited.data.current.overtime, 3);
    assert.equal(limited.data.current.payroll, undefined);
    const full = await ask(hr, question);
    assert.equal(full.data.current.payroll.gross, 2200);
    assert.equal(full.data.current.overtime, 6);
    assert.equal(full.data.previous.payroll, null);
    for (const user of [staff, unassigned]) assert.ok((await ask(user, question)).data.isForbidden);
});

test('In-app alerts use live data and do not reveal another department', async () => {
    const today = startOfDay();
    for (const employee_id of [staff.id, outside.id]) {
        await LeaveRequest.create({ employee_id, type: 'Annual', start_date: today, end_date: today,
            total_days: 1, status: 'Pending', reason: 'private' });
        await Contract.create({ employee_id, type: 'Full-time', status: 'Signed',
            start_date: new Date('2025-01-15'), end_date: new Date(+today + 2 * 86400000), base_salary: 100 });
        await Attendance.create({ employee_id, work_date: today, status: 'CheckedOut', review_status: 'pending_review' });
    }
    const result = await ask(lead, 'Cảnh báo quản trị');
    assert.equal(result.data.pendingReviews, 1);
    assert.equal(result.data.pendingLeaves, 1);
    assert.equal(result.data.expiringContracts.length, 1);
    assert.ok(!JSON.stringify(result).includes('Elsewhere'));
    const alerts = user => request(app).get(api + '/alerts').set('Authorization', user.auth);
    await alerts(staff).expect(403);
    await alerts(unassigned).expect(403);
    assert.ok((await alerts(lead).expect(200)).body.data.some(alert => alert.title.startsWith('1 bản công')));
    assert.ok((await alerts(hr).expect(200)).body.data.some(alert => alert.title.startsWith('2 bản công')));
    await Attendance.updateMany({ review_status: 'pending_review' }, { review_status: 'approved' });
    assert.ok(!(await alerts(lead)).body.data.some(alert => alert.title.includes('chờ rà soát')));
});

test('Privileged report access through chat follows the deployed two-factor policy', async t => {
    const prior = process.env.ENFORCE_2FA_PRIVILEGED;
    t.after(() => {
        if (prior == null) delete process.env.ENFORCE_2FA_PRIVILEGED;
        else process.env.ENFORCE_2FA_PRIVILEGED = prior;
    });
    process.env.ENFORCE_2FA_PRIVILEGED = 'true';
    await User.updateOne({ employee_id: lead.id }, { two_factor_enabled: false });
    const result = await ask(lead, 'Báo cáo quản trị tháng này');
    assert.equal(result.data.isForbidden, true);
    assert.equal(result.data.current, undefined);
});
