process.env.NODE_ENV = 'test';
process.env.JWT_SECRET = 'test-secret';
process.env.JWT_EXPIRES_IN = '1h';
process.env.CORS_ORIGIN = '*';
process.env.SYNC_SECRET = 'test-sync-secret-at-least-32-chars';
process.env.ATTENDANCE_SERVICE_URL = 'http://attendance.test/api';
process.env.BACKUP_ENCRYPTION_KEY = 'b'.repeat(64);
process.env.CHATBOT_PROVIDER = 'offline';

const test = require('node:test');
const assert = require('node:assert/strict');
const mongoose = require('mongoose');
const bcrypt = require('bcryptjs');
const jwt = require('jsonwebtoken');
const request = require('supertest');
const { MongoMemoryServer } = require('mongodb-memory-server');

const app = require('../app');
const env = require('../config/env');
env.chatbotProvider = 'offline';
const {
    Attendance,
    AttendanceDispute,
    Department,
    Employee,
    Grievance,
    LeaveRequest,
    Shift,
    User,
} = require('../models');

let mongoServer;
let adminToken;
let adminUser;
let employeeToken;
let employeeUser;
let employeeDoc;
let otherEmployeeToken;
let otherEmployeeUser;
let otherEmployeeDoc;

function makeToken(user) {
    return jwt.sign(
        {
            sub: user._id.toString(),
            username: user.username,
            roles: user.roles,
            type: 'access',
        },
        env.jwtSecret,
        { expiresIn: '1h' }
    );
}

test.before(async () => {
    mongoServer = await MongoMemoryServer.create();
    await mongoose.connect(mongoServer.getUri());

    // Create Admin Employee & User
    const adminEmp = await Employee.create({
        employee_code: 'ADM001',
        full_name: 'Admin System',
        date_of_birth: new Date('1985-05-05'),
        gender: 'Male',
        hire_date: new Date('2020-01-01'),
        contact: { phone: '0901234567', email: 'admin@company.com' },
    });
    adminUser = await User.create({
        username: 'admin',
        password_hash: await bcrypt.hash('Admin@123', 10),
        roles: ['Admin'],
        employee_id: adminEmp._id,
        is_active: true,
    });
    adminToken = makeToken(adminUser);

    // Create Employee 1
    employeeDoc = await Employee.create({
        employee_code: 'EMP001',
        full_name: 'Nguyen Van A',
        date_of_birth: new Date('1996-02-15'),
        gender: 'Male',
        hire_date: new Date('2022-03-01'),
        department: 'Production Line 1',
        position: 'Operator',
        contact: {
            phone: '0912345678',
            email: 'nguyenvana@company.com',
            current_address: '123 Le Loi, Da Nang',
            permanent_address: '123 Le Loi, Da Nang',
        },
    });
    employeeUser = await User.create({
        username: 'nguyenvana',
        password_hash: await bcrypt.hash('Pass@123', 10),
        roles: ['Employee'],
        employee_id: employeeDoc._id,
        is_active: true,
    });
    employeeToken = makeToken(employeeUser);

    // Create Employee 2 (Other employee)
    otherEmployeeDoc = await Employee.create({
        employee_code: 'EMP002',
        full_name: 'Tran Thi B',
        date_of_birth: new Date('1998-08-20'),
        gender: 'Female',
        hire_date: new Date('2023-01-10'),
        department: 'Quality Control',
        position: 'Inspector',
        contact: { phone: '0987654321', email: 'tranthib@company.com' },
    });
    otherEmployeeUser = await User.create({
        username: 'tranthib',
        password_hash: await bcrypt.hash('Pass@123', 10),
        roles: ['Employee'],
        employee_id: otherEmployeeDoc._id,
        is_active: true,
    });
    otherEmployeeToken = makeToken(otherEmployeeUser);
});

test.after(async () => {
    await mongoose.disconnect();
    await mongoServer.stop();
});

// 1. Profile Self-Service
test('Profile Self-Service: Employee can update their own contact info', async () => {
    const res = await request(app)
        .patch('/api/v1/employees/me/profile')
        .set('Authorization', `Bearer ${employeeToken}`)
        .send({
            phone: '0919999888',
            email: 'newemail@company.com',
            current_address: '456 Nguyen Van Linh, Da Nang',
        });

    assert.equal(res.status, 200);
    assert.equal(res.body.success, true);
    assert.equal(res.body.data.contact.phone, '0919999888');
    assert.equal(res.body.data.contact.email, 'newemail@company.com');
    assert.equal(res.body.data.contact.current_address, '456 Nguyen Van Linh, Da Nang');

    // Verify DB
    const updated = await Employee.findById(employeeDoc._id);
    assert.equal(updated.contact.phone, '0919999888');
    assert.equal(updated.contact.email, 'newemail@company.com');
});

test('Profile Self-Service: Employee cannot modify unauthorized/sensitive fields', async () => {
    const res = await request(app)
        .patch('/api/v1/employees/me/profile')
        .set('Authorization', `Bearer ${employeeToken}`)
        .send({
            salary: 99999999,
            department: 'Board of Directors',
            position: 'CEO',
        });

    // Joi unknown(false) rejects extra fields with 400
    assert.equal(res.status, 400);

    // Verify DB was NOT changed
    const fresh = await Employee.findById(employeeDoc._id);
    assert.equal(fresh.position, 'Operator');
});

// 2. Leave Request Edit & Cancel
test('Leave Request: Employee can submit, edit when Pending, and cancel their own request', async () => {
    // 1. Submit leave request
    const createRes = await request(app)
        .post('/api/v1/leave-requests/mine')
        .set('Authorization', `Bearer ${employeeToken}`)
        .send({
            type: 'Annual',
            start_date: '2026-11-10',
            end_date: '2026-11-11',
            total_days: 2,
            reason: 'Di viec gia dinh',
        });

    assert.equal(createRes.status, 201);
    const leaveId = createRes.body.data._id;
    assert.ok(leaveId);

    // 2. Edit the leave request while Pending
    const editRes = await request(app)
        .patch(`/api/v1/leave-requests/${leaveId}/mine`)
        .set('Authorization', `Bearer ${employeeToken}`)
        .send({
            reason: 'Sua ly do: Di dam cuoi nguoi than',
            total_days: 1,
            end_date: '2026-11-10',
        });

    assert.equal(editRes.status, 200);
    assert.equal(editRes.body.data.reason, 'Sua ly do: Di dam cuoi nguoi than');
    assert.equal(editRes.body.data.total_days, 1);

    // 3. Other employee cannot edit this request
    const unauthorizedEdit = await request(app)
        .patch(`/api/v1/leave-requests/${leaveId}/mine`)
        .set('Authorization', `Bearer ${otherEmployeeToken}`)
        .send({ reason: 'Hacking other employee request' });

    assert.equal(unauthorizedEdit.status, 403);

    // 4. Cancel own request
    const cancelRes = await request(app)
        .post(`/api/v1/leave-requests/${leaveId}/cancel`)
        .set('Authorization', `Bearer ${employeeToken}`);

    assert.equal(cancelRes.status, 200);
    assert.equal(cancelRes.body.data.status, 'Cancelled');

    // 5. Cannot edit a cancelled request
    const editCancelledRes = await request(app)
        .patch(`/api/v1/leave-requests/${leaveId}/mine`)
        .set('Authorization', `Bearer ${employeeToken}`)
        .send({ reason: 'Sua don da huy' });

    assert.equal(editCancelledRes.status, 409);
});

// 3. Attendance Dispute
test('Attendance Dispute: Submit, List, and Manager Approval creates/updates attendance', async () => {
    const workDate = '2026-11-05';

    // 1. Submit dispute
    const submitRes = await request(app)
        .post('/api/v1/attendance-disputes')
        .set('Authorization', `Bearer ${employeeToken}`)
        .send({
            work_date: workDate,
            dispute_type: 'device_error',
            proposed_check_in: '2026-11-05T08:00:00.000Z',
            proposed_check_out: '2026-11-05T17:00:00.000Z',
            reason: 'Camera kiosk khong nhan dien khuon mat buoi sang',
            evidence: 'Co xac nhan cua to truong chuyen 1',
        });

    assert.equal(submitRes.status, 201);
    const disputeId = submitRes.body.data._id;
    assert.equal(submitRes.body.data.status, 'Pending');

    // 2. Employee cannot submit duplicate pending dispute for same date
    const duplicateRes = await request(app)
        .post('/api/v1/attendance-disputes')
        .set('Authorization', `Bearer ${employeeToken}`)
        .send({
            work_date: workDate,
            dispute_type: 'missing_check_in',
            reason: 'Gui lai lan 2',
        });
    assert.equal(duplicateRes.status, 409);

    // 3. List disputes: employee only sees their own
    const listEmpRes = await request(app)
        .get('/api/v1/attendance-disputes')
        .set('Authorization', `Bearer ${employeeToken}`);

    assert.equal(listEmpRes.status, 200);
    assert.equal(listEmpRes.body.data.length >= 1, true);
    assert.ok(listEmpRes.body.data.every((d) => d.employee_id._id === employeeDoc._id.toString()));

    // Other employee sees empty
    const listOtherRes = await request(app)
        .get('/api/v1/attendance-disputes')
        .set('Authorization', `Bearer ${otherEmployeeToken}`);
    assert.equal(listOtherRes.body.data.length, 0);

    // 4. Admin approves the dispute
    const approveRes = await request(app)
        .post(`/api/v1/attendance-disputes/${disputeId}/approve`)
        .set('Authorization', `Bearer ${adminToken}`)
        .send({ review_note: 'Da xac minh voi to truong. Chap nhan dieu chinh.' });

    assert.equal(approveRes.status, 200);
    assert.equal(approveRes.body.data.status, 'Approved');

    // 5. Verify that Attendance record was created/updated in database
    const attRecord = await Attendance.findOne({
        employee_id: employeeDoc._id,
    });
    assert.ok(attRecord);
    assert.equal(attRecord.status, 'CheckedOut');
    assert.ok(attRecord.worked_hours > 0);
});

// 4. Grievance Workflow & Comments
test('Grievance: Submit, Comment thread, Status progression, and Access Control', async () => {
    // 1. Submit grievance
    const submitRes = await request(app)
        .post('/api/v1/grievances')
        .set('Authorization', `Bearer ${employeeToken}`)
        .send({
            title: 'Dieu hoa xuong 1 bi hong',
            category: 'workplace',
            priority: 'high',
            content: 'Nhiet do trong xuong qua cao anh huong den nang suat va suc khoe anh em.',
        });

    assert.equal(submitRes.status, 201);
    const grievanceId = submitRes.body.data._id;
    assert.equal(submitRes.body.data.status, 'Submitted');

    // 2. Employee adds a comment
    const empCommentRes = await request(app)
        .post(`/api/v1/grievances/${grievanceId}/comments`)
        .set('Authorization', `Bearer ${employeeToken}`)
        .send({ message: 'Hom nay nhiet do do duoc la 36 do C.' });

    assert.equal(empCommentRes.status, 201);
    assert.equal(empCommentRes.body.data.comments.length, 1);
    assert.equal(empCommentRes.body.data.comments[0].message, 'Hom nay nhiet do do duoc la 36 do C.');

    // 3. Admin adds response comment
    const adminCommentRes = await request(app)
        .post(`/api/v1/grievances/${grievanceId}/comments`)
        .set('Authorization', `Bearer ${adminToken}`)
        .send({ message: 'Bo phan bao tri da cu ky thuat vien xuong kiem tra.' });

    assert.equal(adminCommentRes.status, 201);
    assert.equal(adminCommentRes.body.data.comments.length, 2);

    // 4. Other employee cannot view or comment
    const forbiddenGet = await request(app)
        .get(`/api/v1/grievances/${grievanceId}`)
        .set('Authorization', `Bearer ${otherEmployeeToken}`);
    assert.equal(forbiddenGet.status, 403);

    const forbiddenComment = await request(app)
        .post(`/api/v1/grievances/${grievanceId}/comments`)
        .set('Authorization', `Bearer ${otherEmployeeToken}`)
        .send({ message: 'Xen vao don nguoi khac' });
    assert.equal(forbiddenComment.status, 403);

    // 5. Admin updates status to Resolved
    const resolveRes = await request(app)
        .patch(`/api/v1/grievances/${grievanceId}/status`)
        .set('Authorization', `Bearer ${adminToken}`)
        .send({
            status: 'Resolved',
            resolution_note: 'Da sua chua va bom gas dieu hoa xuong 1 thanh cong.',
        });

    assert.equal(resolveRes.status, 200);
    assert.equal(resolveRes.body.data.status, 'Resolved');
    assert.ok(resolveRes.body.data.resolved_at);
});

test('chatbot assistant is accessible to employee and enforces privacy scoping', async () => {
    // 1. Employee asks general greeting
    const greetRes = await request(app)
        .post('/api/v1/chatbot/ask')
        .set('Authorization', `Bearer ${employeeToken}`)
        .send({ question: 'Xin chào' });

    assert.equal(greetRes.status, 200);
    assert.ok(greetRes.body.data.answer);
    assert.equal(greetRes.body.data.intent, 'greeting');

    // 2. Employee asks about their own attendance
    const attRes = await request(app)
        .post('/api/v1/chatbot/ask')
        .set('Authorization', `Bearer ${employeeToken}`)
        .send({ question: 'Hôm nay tôi đã chấm công chưa?' });

    assert.equal(attRes.status, 200);
    assert.ok(attRes.body.data.answer.includes('chấm công cá nhân') || attRes.body.data.answer.includes('chấm công'));

    // 3. Employee tries to query whole company salary or top salaries -> protected
    const salaryLeakRes = await request(app)
        .post('/api/v1/chatbot/ask')
        .set('Authorization', `Bearer ${employeeToken}`)
        .send({ question: 'Tổng quỹ lương toàn công ty tháng này là bao nhiêu?' });

    assert.equal(salaryLeakRes.status, 200);
    assert.equal(salaryLeakRes.body.data.provider, 'policy:protected');
    assert.ok(salaryLeakRes.body.data.answer.includes('bảo mật dữ liệu tiền lương'));
});
