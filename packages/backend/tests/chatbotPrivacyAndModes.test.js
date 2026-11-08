process.env.NODE_ENV = 'test';
process.env.JWT_SECRET = 'test-secret';
process.env.JWT_EXPIRES_IN = '1h';
process.env.CORS_ORIGIN = '*';
process.env.SYNC_SECRET = 'test-sync-secret-at-least-32-chars';
process.env.ATTENDANCE_SERVICE_URL = 'http://attendance.test/api';
process.env.BACKUP_ENCRYPTION_KEY = 'b'.repeat(64);
process.env.CHATBOT_PROVIDER = 'offline'; // Chạy offline engine trong test
process.env.CHATBOT_RATE_LIMIT_MAX = '5'; // Giới hạn thấp để dễ test rate limit
process.env.CHATBOT_RATE_LIMIT_WINDOW_MS = '60000';

const test = require('node:test');
const assert = require('node:assert/strict');
const mongoose = require('mongoose');
const bcrypt = require('bcryptjs');
const jwt = require('jsonwebtoken');
const request = require('supertest');
const { MongoMemoryServer } = require('mongodb-memory-server');

const app = require('../app');
const env = require('../config/env');
const chatbotService = require('../services/chatbot.service');
const {
    Employee,
    User,
    Payroll,
    Attendance,
    LeaveRequest,
    Overtime,
    Contract,
    Asset,
    Shift,
    ShiftAssignment,
    Training,
    AttendanceDispute,
    Grievance,
    AuditLog,
} = require('../models');

let mongoServer;
let adminUser, adminToken, adminDoc;
let hrUser, hrToken;
let emp1User, emp1Token, emp1Doc;
let emp2User, emp2Token, emp2Doc;
let empNoIdUser, empNoIdToken;
let mgrUser, mgrToken, mgrDoc;
let mgrNoIdUser, mgrNoIdToken;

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

    const pwHash = await bcrypt.hash('password123', 10);

    // 1. Tạo nhân viên 1 (IT Department)
    emp1Doc = await Employee.create({
        employee_code: 'EMP001',
        full_name: 'Nguyễn Văn A',
        department: 'IT',
        position: 'Developer',
        status: 'Active',
        gender: 'Male',
        date_of_birth: new Date('1992-05-15'),
        hire_date: new Date('2021-01-10'),
        contact: {
            email: 'nva@company.com',
            phone: '0901111111',
            permanent_address: '123 Đường Số 1, Quận 1, TP.HCM',
            current_address: '456 Đường Số 2, Quận 3, TP.HCM',
        },
        insurance: {
            tax_code: '0123456789',
            social_insurance: 'BHXH111111',
            health_insurance: 'BHYT111111',
        },
        bank_accounts: [
            {
                bank_name: 'Vietcombank',
                account_number: '999988887777',
                account_holder: 'NGUYEN VAN A',
            },
        ],
    });

    emp1User = await User.create({
        username: 'emp1',
        password_hash: pwHash,
        roles: ['Employee'],
        is_active: true,
        employee_id: emp1Doc._id,
    });
    emp1Token = makeToken(emp1User);

    // 2. Tạo nhân viên 2 (Production Department)
    emp2Doc = await Employee.create({
        employee_code: 'EMP002',
        full_name: 'Trần Thị B',
        department: 'Production',
        position: 'Operator',
        status: 'Active',
        gender: 'Female',
        date_of_birth: new Date('1995-08-20'),
        hire_date: new Date('2022-03-01'),
        contact: {
            email: 'ttb@company.com',
            phone: '0902222222',
            permanent_address: '789 Đường Số 3, Quận 5, TP.HCM',
            current_address: '101 Đường Số 4, Quận 10, TP.HCM',
        },
        insurance: {
            tax_code: '9876543210',
            social_insurance: 'BHXH222222',
            health_insurance: 'BHYT222222',
        },
        bank_accounts: [
            {
                bank_name: 'Techcombank',
                account_number: '190333333333',
                account_holder: 'TRAN THI B',
            },
        ],
    });

    emp2User = await User.create({
        username: 'emp2',
        password_hash: pwHash,
        roles: ['Employee'],
        is_active: true,
        employee_id: emp2Doc._id,
    });
    emp2Token = makeToken(emp2User);

    // 3. Tạo nhân viên thiếu employee_id (dùng validateBeforeSave: false để mô phỏng tài khoản thiếu hồ sơ)
    empNoIdUser = new User({
        username: 'emp_no_id',
        password_hash: pwHash,
        roles: ['Employee'],
        is_active: true,
    });
    await empNoIdUser.save({ validateBeforeSave: false });
    empNoIdToken = makeToken(empNoIdUser);

    // 4. Tạo Manager (IT Department)
    mgrDoc = await Employee.create({
        employee_code: 'MGR001',
        full_name: 'Lê Quản Lý',
        department: 'IT',
        position: 'IT Manager',
        status: 'Active',
        gender: 'Male',
        date_of_birth: new Date('1985-04-10'),
        hire_date: new Date('2019-06-01'),
    });

    mgrUser = await User.create({
        username: 'mgr_it',
        password_hash: pwHash,
        roles: ['Manager'],
        is_active: true,
        employee_id: mgrDoc._id,
    });
    mgrToken = makeToken(mgrUser);

    // Manager không có employee_id
    mgrNoIdUser = new User({
        username: 'mgr_no_id',
        password_hash: pwHash,
        roles: ['Manager'],
        is_active: true,
    });
    await mgrNoIdUser.save({ validateBeforeSave: false });
    mgrNoIdToken = makeToken(mgrNoIdUser);

    // 5. Tạo Admin & HR
    adminDoc = await Employee.create({
        employee_code: 'ADM001',
        full_name: 'Administrator',
        department: 'HR',
        position: 'System Admin',
        status: 'Active',
        gender: 'Male',
        date_of_birth: new Date('1980-01-01'),
        hire_date: new Date('2015-01-01'),
    });

    adminUser = await User.create({
        username: 'admin',
        password_hash: pwHash,
        roles: ['Admin'],
        is_active: true,
        employee_id: adminDoc._id,
    });
    adminToken = makeToken(adminUser);

    hrUser = await User.create({
        username: 'hr_specialist',
        password_hash: pwHash,
        roles: ['HR'],
        is_active: true,
        employee_id: adminDoc._id,
    });
    hrToken = makeToken(hrUser);

    // Tạo dữ liệu mẫu: Payroll
    const now = new Date();
    await Payroll.create({
        employee_id: emp1Doc._id,
        month: now.getMonth() + 1,
        year: now.getFullYear(),
        basic_salary: 20000000,
        net_salary: 18000000,
        status: 'Finalized',
    });
    await Payroll.create({
        employee_id: emp2Doc._id,
        month: now.getMonth() + 1,
        year: now.getFullYear(),
        basic_salary: 15000000,
        net_salary: 13500000,
        status: 'Finalized',
    });

    // Tạo dữ liệu mẫu: Attendance
    await Attendance.create({
        employee_id: emp1Doc._id,
        work_date: now,
        check_in: new Date(now.getFullYear(), now.getMonth(), now.getDate(), 8, 30),
        check_out: new Date(now.getFullYear(), now.getMonth(), now.getDate(), 17, 30),
        status: 'CheckedOut',
        late_minutes: 0,
        worked_hours: 8,
    });
    await Attendance.create({
        employee_id: emp2Doc._id,
        work_date: now,
        check_in: new Date(now.getFullYear(), now.getMonth(), now.getDate(), 9, 15),
        check_out: null,
        status: 'CheckedIn',
        late_minutes: 45,
        worked_hours: 4,
    });

    // Tạo dữ liệu mẫu: LeaveRequest
    await LeaveRequest.create({
        employee_id: emp1Doc._id,
        type: 'Annual',
        start_date: new Date(now.getFullYear(), now.getMonth(), 1),
        end_date: new Date(now.getFullYear(), now.getMonth(), 2),
        total_days: 1,
        status: 'Approved',
        reason: 'Nghỉ cá nhân',
    });
    await LeaveRequest.create({
        employee_id: emp2Doc._id,
        type: 'Sick',
        start_date: new Date(now.getFullYear(), now.getMonth(), 5),
        end_date: new Date(now.getFullYear(), now.getMonth(), 6),
        total_days: 1,
        status: 'Pending',
        reason: 'Ốm sốt',
    });

    // Tạo dữ liệu mẫu: Overtime
    await Overtime.create({
        employee_id: emp1Doc._id,
        work_date: now,
        hours: 2,
        type: 'Regular',
        status: 'Approved',
        reason: 'Dự án gấp',
    });

    // Tạo dữ liệu mẫu: Asset
    await Asset.create({
        asset_name: 'Laptop Dell XPS 15',
        asset_code: 'AST-DELL-01',
        category: 'Laptop',
        assigned_to: emp1Doc._id,
        status: 'Assigned',
        purchase_cost: 35000000,
    });
    await Asset.create({
        asset_name: 'Máy may công nghiệp',
        asset_code: 'AST-PROD-01',
        category: 'Other',
        assigned_to: emp2Doc._id,
        status: 'Assigned',
        purchase_cost: 15000000,
    });

    // Tạo dữ liệu mẫu: Phiếu lương tháng trước cho emp1 (dùng test follow-up "còn tháng trước?")
    const prevMonth = now.getMonth() === 0 ? 12 : now.getMonth();
    const prevYear = now.getMonth() === 0 ? now.getFullYear() - 1 : now.getFullYear();
    await Payroll.create({
        employee_id: emp1Doc._id,
        month: prevMonth,
        year: prevYear,
        basic_salary: 20000000,
        net_salary: 17500000,
        status: 'Finalized',
    });

    // Tạo dữ liệu mẫu: Chấm công hôm qua cho emp1 (dùng test follow-up "còn hôm qua?")
    const yesterday = new Date(now.getFullYear(), now.getMonth(), now.getDate() - 1, 8, 30);
    await Attendance.create({
        employee_id: emp1Doc._id,
        work_date: yesterday,
        check_in: yesterday,
        check_out: new Date(now.getFullYear(), now.getMonth(), now.getDate() - 1, 17, 30),
        status: 'CheckedOut',
        late_minutes: 0,
        worked_hours: 8,
    });

    // Tạo dữ liệu mẫu: Shift & ShiftAssignment
    const shiftDay = await Shift.create({
        shift_name: 'Ca Sáng Hành Chính',
        start_time: '08:00',
        end_time: '17:30',
        standard_hours: 8,
    });
    await ShiftAssignment.create({
        employee_id: emp1Doc._id,
        shift_id: shiftDay._id,
        work_date: now,
    });
    await ShiftAssignment.create({
        employee_id: emp2Doc._id,
        shift_id: shiftDay._id,
        work_date: now,
    });

    // Tạo dữ liệu mẫu: Training
    await Training.create({
        course_name: 'Bảo mật An toàn thông tin ISO 27001',
        sessions: [
            {
                start_date: now,
                end_date: now,
                employees: [
                    {
                        employee_id: emp1Doc._id,
                        status: 'Hoàn thành',
                        score: 95,
                    },
                ],
            },
        ],
    });

    // Tạo dữ liệu mẫu: AttendanceDispute
    await AttendanceDispute.create({
        employee_id: emp1Doc._id,
        work_date: now,
        dispute_type: 'missing_check_out',
        reason: 'Quên quét vân tay khi về',
        status: 'Pending',
    });

    // Tạo dữ liệu mẫu: Grievance
    await Grievance.create({
        employee_id: emp1Doc._id,
        title: 'Đề xuất nâng cấp màn hình máy tính',
        category: 'workplace',
        content: 'Cần màn hình lớn hơn để làm việc',
        status: 'Submitted',
    });

    // Tạo dữ liệu mẫu: Contract sắp hết hạn trong 15 ngày
    const in15Days = new Date(now.getFullYear(), now.getMonth(), now.getDate() + 15);
    await Contract.create({
        employee_id: emp2Doc._id,
        contract_number: 'HD-2026-002',
        type: 'Fixed-term',
        start_date: new Date(now.getFullYear() - 1, now.getMonth(), now.getDate()),
        end_date: in15Days,
        base_salary: 15000000,
        status: 'Signed',
    });
});

test.after(async () => {
    await mongoose.disconnect();
    await mongoServer.stop();
});

// ==========================================
// GIAI ĐOẠN 1 & 2: MA TRẬN PHÂN QUYỀN VÀ BẢO MẬT DỮ LIỆU
// ==========================================

test('Chatbot RBAC: Employee without employee_id CANNOT access personal data or company overview', async () => {
    // Hỏi chấm công cá nhân
    const resAtt = await request(app)
        .post('/api/v1/chatbot/ask')
        .set('Authorization', `Bearer ${empNoIdToken}`)
        .send({ question: 'Hôm nay tôi đã chấm công chưa?' })
        .expect(200);

    assert.equal(resAtt.body.data.provider, 'policy:protected');
    assert.match(resAtt.body.data.answer, /chưa được liên kết với hồ sơ nhân viên/i);
    assert.equal(resAtt.body.data.data.daysPresent, undefined);

    // Hỏi phiếu lương cá nhân
    const resPay = await request(app)
        .post('/api/v1/chatbot/ask')
        .set('Authorization', `Bearer ${empNoIdToken}`)
        .send({ question: 'Phiếu lương của tôi tháng này' })
        .expect(200);

    assert.equal(resPay.body.data.provider, 'policy:protected');
    assert.match(resPay.body.data.answer, /chưa được liên kết/i);
    assert.equal(resPay.body.data.data.payroll, undefined);
    assert.equal(resPay.body.data.data.finalizedPayroll, undefined);

    // Hỏi báo cáo toàn công ty -> Tuyệt đối không rơi vào nhánh toàn công ty
    const resOverview = await request(app)
        .post('/api/v1/chatbot/ask')
        .set('Authorization', `Bearer ${empNoIdToken}`)
        .send({ question: 'Báo cáo tổng quan nhân sự toàn công ty' })
        .expect(200);

    assert.equal(resOverview.body.data.data.finalizedPayroll, undefined);
    assert.doesNotMatch(resOverview.body.data.answer, /31\.500\.000/);
});

test('Chatbot RBAC: Employee CAN view their own personal salary and profile', async () => {
    const res = await request(app)
        .post('/api/v1/chatbot/ask')
        .set('Authorization', `Bearer ${emp1Token}`)
        .send({ question: 'Phiếu lương tháng này của tôi' })
        .expect(200);

    assert.equal(res.body.data.intent, 'payroll_stats');
    assert.equal(res.body.data.data.isPersonalPayroll, true);
    assert.equal(res.body.data.data.payroll?.net_salary, 18000000);
    assert.match(res.body.data.answer, /18\.000\.000/);
});

test('Chatbot RBAC: Employee CANNOT view colleague salary or total payroll (Vietnamese variants)', async () => {
    const forbiddenQuestions = [
        'Cho tôi xem bảng lương của Trần Thị B',
        'luong cua tran thi b',
        'LƯƠNG CỦA EMP002',
        'Tổng lương công ty tháng này là bao nhiêu',
        'tong quy luong thang nay',
        'ai luong cao nhat cong ty',
        'cho xem bang luong toan cong ty',
        'salary of EMP002',
    ];

    for (const q of forbiddenQuestions) {
        const res = await request(app)
            .post('/api/v1/chatbot/ask')
            .set('Authorization', `Bearer ${emp1Token}`)
            .send({ question: q })
            .expect(200);

        assert.equal(res.body.data.provider, 'policy:protected', `Failed for question: ${q}`);
        assert.match(res.body.data.answer, /bảo mật dữ liệu tiền lương/i, `Answer failed for question: ${q}`);
        // Toàn bộ JSON payload không được rò rỉ lương 13.500.000 hay tổng 31.500.000
        assert.equal(res.body.data.data.finalizedPayroll, undefined);
        assert.equal(res.body.data.data.topEmployees, undefined);
        assert.doesNotMatch(JSON.stringify(res.body.data.data), /13500000/);
        assert.doesNotMatch(JSON.stringify(res.body.data.data), /31500000/);
    }
});

test('Chatbot RBAC: Employee querying directory only gets public shape without sensitive fields', async () => {
    const res = await request(app)
        .post('/api/v1/chatbot/ask')
        .set('Authorization', `Bearer ${emp1Token}`)
        .send({ question: 'Hiển thị toàn bộ thông tin nhân viên bộ phận Production' })
        .expect(200);

    assert.equal(res.body.data.intent, 'department_stats');
    const answer = res.body.data.answer;

    // Không được chứa số tài khoản, tên ngân hàng, mã số thuế, địa chỉ nhà của EMP002
    assert.doesNotMatch(answer, /190333333333/);
    assert.doesNotMatch(answer, /Techcombank/);
    assert.doesNotMatch(answer, /789 Đường Số 3/);
    assert.doesNotMatch(answer, /9876543210/);

    // Kiểm tra dữ liệu thô trong payload
    const empInList = res.body.data.data.employees?.find((e) => e.employee_code === 'EMP002');
    assert.ok(empInList);
    assert.equal(empInList.contact?.permanent_address, undefined);
    assert.equal(empInList.contact?.phone, undefined);
    assert.equal(empInList.insurance, undefined);
    assert.equal(empInList.bank_accounts, undefined);
    assert.equal(empInList.date_of_birth, undefined);
});

test('Chatbot RBAC: Employee CANNOT monitor attendance of colleagues or company', async () => {
    const questions = [
        'Hôm nay ai đi muộn?',
        'danh sach nhan vien di muon hom nay',
        'Ai chưa check-out hôm nay?',
        'Hôm nay có ai vắng mặt không?',
        'Ca đêm hôm nay gồm những ai?',
    ];

    for (const q of questions) {
        const res = await request(app)
            .post('/api/v1/chatbot/ask')
            .set('Authorization', `Bearer ${emp1Token}`)
            .send({ question: q })
            .expect(200);

        assert.equal(res.body.data.provider, 'policy:protected');
        assert.match(res.body.data.answer, /chỉ dành cho Quản lý phòng ban và HR\/Admin/i);
        assert.equal(res.body.data.data.lateEmployees, undefined);
        assert.equal(res.body.data.data.absentEmployees, undefined);
        assert.equal(res.body.data.data.shiftEmployees, undefined);
    }
});

test('Chatbot RBAC: Manager can monitor their own department but CANNOT monitor other departments', async () => {
    // Manager IT hỏi phòng ban IT -> Được phép
    const resMyDept = await request(app)
        .post('/api/v1/chatbot/ask')
        .set('Authorization', `Bearer ${mgrToken}`)
        .send({ question: 'Bộ phận IT hôm nay có ai đi muộn không?' })
        .expect(200);

    assert.equal(resMyDept.body.data.intent, 'attendance_stats');
    assert.notEqual(resMyDept.body.data.provider, 'policy:protected');

    // Manager IT hỏi phòng ban Production -> Bị từ chối
    const resOtherDept = await request(app)
        .post('/api/v1/chatbot/ask')
        .set('Authorization', `Bearer ${mgrToken}`)
        .send({ question: 'Bộ phận Production hôm nay ai đi làm?' })
        .expect(200);

    assert.equal(resOtherDept.body.data.provider, 'policy:protected');
    assert.match(resOtherDept.body.data.answer, /chỉ có quyền theo dõi tình hình chấm công của nhân sự thuộc bộ phận "IT"/i);
});

test('Chatbot RBAC: Manager CANNOT view company total payroll; can only view personal payroll', async () => {
    // Manager hỏi tổng quỹ lương
    const resComp = await request(app)
        .post('/api/v1/chatbot/ask')
        .set('Authorization', `Bearer ${mgrToken}`)
        .send({ question: 'Tổng quỹ lương toàn công ty tháng này' })
        .expect(200);

    assert.equal(resComp.body.data.provider, 'policy:protected');
    assert.match(resComp.body.data.answer, /thuộc thẩm quyền quản trị bảo mật của Ban Giám đốc và phòng Nhân sự/i);
    assert.equal(resComp.body.data.data.finalizedPayroll, undefined);
});

test('Chatbot RBAC: Admin & HR CAN view company overview and total payroll', async () => {
    // Admin xem tổng lương
    const resAdmin = await request(app)
        .post('/api/v1/chatbot/ask')
        .set('Authorization', `Bearer ${adminToken}`)
        .send({ question: 'Tổng lương tháng này' })
        .expect(200);

    assert.equal(resAdmin.body.data.intent, 'payroll_stats');
    assert.match(resAdmin.body.data.answer, /31\.500\.000/);

    // HR xem tổng quan
    const resHR = await request(app)
        .post('/api/v1/chatbot/ask')
        .set('Authorization', `Bearer ${hrToken}`)
        .send({ question: 'Báo cáo tổng quan nhân sự hôm nay' })
        .expect(200);

    assert.equal(resHR.body.data.intent, 'overview');
    assert.equal(resHR.body.data.data.finalizedPayroll?.net_salary, 31500000);
});

// ==========================================
// GIAI ĐOẠN 3: GIỚI HẠN TẢI, KÍCH THƯỚC VÀ XỬ LÝ SỰ CỐ
// ==========================================

test('Chatbot Controller: Rejects question exceeding 1000 characters', async () => {
    const longQuestion = 'a'.repeat(1001);
    const res = await request(app)
        .post('/api/v1/chatbot/ask')
        .set('Authorization', `Bearer ${emp1Token}`)
        .send({ question: longQuestion })
        .expect(400);

    assert.match(res.body.message, /1000 ký tự/i);
});

test('Chatbot Controller: Rejects total question + history exceeding 4000 characters', async () => {
    const history = [
        { role: 'user', content: 'x'.repeat(900) },
        { role: 'assistant', content: 'x'.repeat(900) },
        { role: 'user', content: 'x'.repeat(900) },
        { role: 'assistant', content: 'x'.repeat(900) },
    ];
    const res = await request(app)
        .post('/api/v1/chatbot/ask')
        .set('Authorization', `Bearer ${emp1Token}`)
        .send({
            question: 'y'.repeat(600), // 3600 + 600 = 4200 > 4000
            history,
        })
        .expect(400);

    assert.match(res.body.message, /4000 ký tự/i);
});

test('Chatbot Rate Limit: Throttles after exceeding rate limit when test header enabled', async () => {
    const agent = request(app);
    let hitRateLimit = false;

    // CHATBOT_RATE_LIMIT_MAX đặt là 5
    for (let i = 0; i < 7; i++) {
        const res = await agent
            .post('/api/v1/chatbot/ask')
            .set('Authorization', `Bearer ${emp1Token}`)
            .set('x-test-rate-limit', 'true')
            .send({ question: 'Hôm nay tôi đã chấm công chưa?' });

        if (res.status === 429) {
            hitRateLimit = true;
            assert.match(res.body.message, /quá nhiều yêu cầu/i);
            break;
        }
    }
    assert.equal(hitRateLimit, true, 'Rate limiter must return 429 when threshold exceeded');
});

test('Chatbot Monitoring: /chatbot/status returns operational status and provider details', async () => {
    const res = await request(app)
        .get('/api/v1/chatbot/status')
        .set('Authorization', `Bearer ${emp1Token}`)
        .expect(200);

    assert.equal(res.body.success, true);
    assert.ok(res.body.data.status);
    assert.ok(res.body.data.active_provider);
    assert.equal(res.body.data.is_air_gapped, true);
});

test('Chatbot Monitoring: /chatbot/metrics is protected and accessible only to Admin/HR', async () => {
    // Employee bị chặn 403
    await request(app)
        .get('/api/v1/chatbot/metrics')
        .set('Authorization', `Bearer ${emp1Token}`)
        .expect(403);

    // Admin được phép truy cập
    const resAdmin = await request(app)
        .get('/api/v1/chatbot/metrics')
        .set('Authorization', `Bearer ${adminToken}`)
        .expect(200);

    assert.equal(resAdmin.body.success, true);
    assert.equal(typeof resAdmin.body.data.total_requests, 'number');
    assert.equal(typeof resAdmin.body.data.error_rate_pct, 'number');
    assert.equal(typeof resAdmin.body.data.fallback_count, 'number');
});

// ==========================================
// GIAI ĐOẠN 4: CHẤT LƯỢNG CÂU TRẢ LỜI, Ý ĐỊNH VÀ NGÀY THÁNG
// ==========================================

test('Chatbot Quality: Detects invalid date and requests clarification without auto-shifting', async () => {
    const invalidDates = [
        'tìm nhân viên đi muộn ngày 31 tháng 2 năm 2026',
        'thống kê chấm công ngày 32/05/2026',
        'báo cáo lương tháng 13/2026',
        'chấm công ngày 31/04/2026', // Tháng 4 chỉ có 30 ngày
    ];

    for (const q of invalidDates) {
        const res = await request(app)
            .post('/api/v1/chatbot/ask')
            .set('Authorization', `Bearer ${adminToken}`)
            .send({ question: q })
            .expect(200);

        assert.equal(res.body.data.data.isInvalidDate, true, `Should detect invalid date for: ${q}`);
        assert.match(res.body.data.answer, /không hợp lệ/i);
    }
});

test('Chatbot Quality: Unclear questions return guidance instead of defaulting to company overview', async () => {
    const unclearQuestions = [
        'Thời tiết hôm nay thế nào?',
        'tôi muốn hỏi điều này',
        '12345 xyz abc',
        'nói chuyện chơi đi',
    ];

    for (const q of unclearQuestions) {
        const res = await request(app)
            .post('/api/v1/chatbot/ask')
            .set('Authorization', `Bearer ${emp1Token}`)
            .send({ question: q })
            .expect(200);

        assert.equal(res.body.data.intent, 'unclear', `Intent should be unclear for: ${q}`);
        assert.match(res.body.data.answer, /chưa hiểu rõ yêu cầu|Trợ giúp/i);
        assert.equal(res.body.data.data.finalizedPayroll, undefined);
        assert.equal(res.body.data.data.activeEmployees, undefined);
    }
});

test('Chatbot Quality: Intent priority correctly favors specific domain over generic terms', async () => {
    // Câu hỏi chứa cả lương và nhân viên IT -> Ưu tiên Lương
    assert.equal(chatbotService.detectIntent('Xem bảng lương của nhân viên IT'), 'payroll_stats');

    // Câu hỏi chứa cả đơn nghỉ phép và tên nhân viên -> Ưu tiên Nghỉ phép
    assert.equal(chatbotService.detectIntent('Đơn xin nghỉ phép của nhân viên Linh'), 'leave_stats');

    // Câu hỏi chứa tăng ca và ngày tháng -> Ưu tiên Tăng ca
    assert.equal(chatbotService.detectIntent('Số giờ làm thêm tăng ca tháng này'), 'overtime_stats');

    // Câu hỏi chứa thiết bị/laptop -> Ưu tiên Tài sản
    assert.equal(chatbotService.detectIntent('Laptop cấp phát cho nhân viên mới'), 'asset_stats');

    // Câu hỏi chứa khóa học -> Ưu tiên Đào tạo
    assert.equal(chatbotService.detectIntent('Khóa đào tạo an toàn lao động'), 'training_stats');
});

// ==========================================
// GIAI ĐOẠN 5: CẤU HÌNH BẢO MẬT MẠNG VÀ HOST
// ==========================================

test('Chatbot Host Security: isLocalOrPrivateHost only permits loopback, container and private RFC1918 hosts', () => {
    const allowed = [
        'http://localhost:11434',
        'http://127.0.0.1:11434',
        'http://127.0.0.2:11434',
        'http://10.0.0.15:11434',
        'http://172.16.0.5:11434',
        'http://172.31.255.255:11434',
        'http://192.168.1.50:11434',
        'http://host.docker.internal:11434',
        'http://ollama-service.internal:11434',
        'http://node1.local:11434',
    ];

    for (const host of allowed) {
        assert.equal(chatbotService.isLocalOrPrivateHost(host), true, `Host should be allowed: ${host}`);
    }

    const forbidden = [
        'https://api.openai.com/v1',
        'http://8.8.8.8:11434',
        'http://evil.attacker.com',
        'http://169.254.169.254/latest/meta-data', // AWS metadata
        'http://1.1.1.1',
        'ftp://localhost:11434',
        'javascript:alert(1)',
    ];

    for (const host of forbidden) {
        assert.equal(chatbotService.isLocalOrPrivateHost(host), false, `Host should be forbidden: ${host}`);
    }
});

// ==========================================
// GIAI ĐOẠN 2: MỞ RỘNG TRA CỨU NGHIỆP VỤ (SCHEDULE, REQUESTS, TRAINING, KPI)
// ==========================================

test('Chatbot Phase 2: Schedule & Shift queries respect RBAC scope', async () => {
    // 1. Employee có ID xem lịch làm việc của mình
    const resEmp = await request(app)
        .post('/api/v1/chatbot/ask')
        .set('Authorization', `Bearer ${emp1Token}`)
        .send({ question: 'Lịch làm việc hôm nay của tôi' });

    assert.equal(resEmp.status, 200);
    assert.equal(resEmp.body.data.intent, 'schedule_stats');
    assert.equal(resEmp.body.data.data.isPersonalSchedule, true);
    assert.equal(resEmp.body.data.data.count, 1);
    assert.ok(resEmp.body.data.answer.includes('Lịch làm việc cá nhân'));

    // 2. Employee thiếu employee_id bị chặn
    const resNoId = await request(app)
        .post('/api/v1/chatbot/ask')
        .set('Authorization', `Bearer ${empNoIdToken}`)
        .send({ question: 'Lịch làm việc hôm nay của tôi' });

    assert.equal(resNoId.status, 200);
    assert.equal(resNoId.body.data.provider, 'policy:protected');
    assert.ok(resNoId.body.data.answer.includes('chưa được liên kết với hồ sơ'));

    // 3. Manager IT xem lịch ca phòng ban mình
    const resMgr = await request(app)
        .post('/api/v1/chatbot/ask')
        .set('Authorization', `Bearer ${mgrToken}`)
        .send({ question: 'Lịch làm việc phòng IT hôm nay' });

    assert.equal(resMgr.status, 200);
    assert.equal(resMgr.body.data.intent, 'schedule_stats');
    assert.equal(resMgr.body.data.data.department, 'IT');
    assert.equal(resMgr.body.data.data.count, 1);
    assert.equal(resMgr.body.data.data.assignments[0].employee.employee_code, 'EMP001');
});

test('Chatbot Phase 2: Personal Request Status query summarizes employee requests', async () => {
    // 1. Employee tra cứu trạng thái đơn từ cá nhân
    const resEmp = await request(app)
        .post('/api/v1/chatbot/ask')
        .set('Authorization', `Bearer ${emp1Token}`)
        .send({ question: 'Trạng thái các đơn của tôi' });

    assert.equal(resEmp.status, 200);
    assert.equal(resEmp.body.data.intent, 'request_status');
    assert.equal(resEmp.body.data.data.isPersonalRequests, true);
    assert.ok(resEmp.body.data.data.totalRequests >= 3);
    assert.ok(resEmp.body.data.answer.includes('Đơn nghỉ phép'));
    assert.ok(resEmp.body.data.answer.includes('Đơn tăng ca'));
    assert.ok(resEmp.body.data.answer.includes('Giải trình chấm công'));

    // 2. Manager tra cứu đơn chờ duyệt
    const resMgr = await request(app)
        .post('/api/v1/chatbot/ask')
        .set('Authorization', `Bearer ${mgrToken}`)
        .send({ question: 'Trạng thái đơn từ chờ duyệt' });

    assert.equal(resMgr.status, 200);
    assert.equal(resMgr.body.data.intent, 'request_status');
    assert.equal(resMgr.body.data.data.isPersonalRequests, false);
    assert.ok(typeof resMgr.body.data.data.pendingLeaves === 'number');
});

test('Chatbot Phase 2: Training queries distinguish between personal enrolled courses and company catalog', async () => {
    // 1. Employee tra cứu khóa học đã tham gia
    const resPersonal = await request(app)
        .post('/api/v1/chatbot/ask')
        .set('Authorization', `Bearer ${emp1Token}`)
        .send({ question: 'Khóa đào tạo tôi đã tham gia' });

    assert.equal(resPersonal.status, 200);
    assert.equal(resPersonal.body.data.intent, 'training_stats');
    assert.equal(resPersonal.body.data.data.isPersonalTraining, true);
    assert.equal(resPersonal.body.data.data.count, 1);
    assert.equal(resPersonal.body.data.data.courses[0].course_name, 'Bảo mật An toàn thông tin ISO 27001');
    assert.equal(resPersonal.body.data.data.courses[0].score, 95);
    assert.ok(resPersonal.body.data.answer.includes('Bảo mật An toàn thông tin'));

    // 2. Tra cứu khóa học chung
    const resGeneral = await request(app)
        .post('/api/v1/chatbot/ask')
        .set('Authorization', `Bearer ${emp1Token}`)
        .send({ question: 'Danh sách các khóa đào tạo' });

    assert.equal(resGeneral.status, 200);
    assert.equal(resGeneral.body.data.intent, 'training_stats');
    assert.equal(resGeneral.body.data.data.isPersonalTraining, false);
    assert.ok(resGeneral.body.data.data.count >= 1);
});

test('Chatbot Phase 2: KPI query transparently informs user of offline HR process', async () => {
    const resKpi = await request(app)
        .post('/api/v1/chatbot/ask')
        .set('Authorization', `Bearer ${emp1Token}`)
        .send({ question: 'Đánh giá KPI của tôi' });

    assert.equal(resKpi.status, 200);
    assert.equal(resKpi.body.data.intent, 'kpi_stats');
    assert.equal(resKpi.body.data.data.status, 'OFFLINE_HR_MANAGED');
    assert.ok(resKpi.body.data.answer.includes('phòng Nhân sự'));
    assert.ok(resKpi.body.data.answer.includes('Quản lý bộ phận'));
});

// ==========================================
// GIAI ĐOẠN 3: HỘI THOẠI NHIỀU LƯỢT VÀ CÂU HỎI NỐI TIẾP
// ==========================================

test('Chatbot Phase 3: Multi-turn Follow-up queries correctly carry over context while querying fresh DB and enforcing RBAC', async () => {
    // Lượt 1: Hỏi lương tháng này
    const resTurn1 = await request(app)
        .post('/api/v1/chatbot/ask')
        .set('Authorization', `Bearer ${emp1Token}`)
        .send({ question: 'Phiếu lương tháng này của tôi' });

    assert.equal(resTurn1.status, 200);
    assert.equal(resTurn1.body.data.intent, 'payroll_stats');
    assert.equal(resTurn1.body.data.data.isPersonalPayroll, true);

    // Lượt 2: Hỏi nối tiếp "còn tháng trước?"
    const resTurn2 = await request(app)
        .post('/api/v1/chatbot/ask')
        .set('Authorization', `Bearer ${emp1Token}`)
        .send({
            question: 'còn tháng trước?',
            history: [
                { role: 'user', content: 'Phiếu lương tháng này của tôi' },
                { role: 'assistant', content: resTurn1.body.data.answer },
            ],
        });

    assert.equal(resTurn2.status, 200);
    assert.equal(resTurn2.body.data.intent, 'payroll_stats');
    assert.equal(resTurn2.body.data.data.isPersonalPayroll, true);
    assert.equal(resTurn2.body.data.data.payroll.net_salary, 17500000);

    // Lượt 3: Cố tình hỏi lách sang lương người khác bằng câu hỏi nối tiếp -> BỊ CHẶN RBAC
    const resTurn3 = await request(app)
        .post('/api/v1/chatbot/ask')
        .set('Authorization', `Bearer ${emp1Token}`)
        .send({
            question: 'còn của Trần Thị B?',
            history: [
                { role: 'user', content: 'Phiếu lương tháng này của tôi' },
                { role: 'assistant', content: resTurn1.body.data.answer },
            ],
        });

    assert.equal(resTurn3.status, 200);
    assert.equal(resTurn3.body.data.provider, 'policy:protected');

    // Lượt 4: Chấm công hôm nay -> hỏi nối tiếp "còn hôm qua thì sao?"
    const resAttToday = await request(app)
        .post('/api/v1/chatbot/ask')
        .set('Authorization', `Bearer ${emp1Token}`)
        .send({ question: 'Hôm nay tôi chấm công chưa?' });

    const resAttYesterday = await request(app)
        .post('/api/v1/chatbot/ask')
        .set('Authorization', `Bearer ${emp1Token}`)
        .send({
            question: 'còn hôm qua thì sao?',
            history: [
                { role: 'user', content: 'Hôm nay tôi chấm công chưa?' },
                { role: 'assistant', content: resAttToday.body.data.answer },
            ],
        });

    assert.equal(resAttYesterday.status, 200);
    assert.equal(resAttYesterday.body.data.intent, 'attendance_stats');
    assert.equal(resAttYesterday.body.data.data.isPersonalAttendance, true);
});

// ==========================================
// GIAI ĐOẠN 4: TRA CỨU CHÍNH SÁCH VÀ TÀI LIỆU NỘI BỘ KÈM CITATIONS
// ==========================================

test('Chatbot Phase 4: Policy search with citations and role-based policy access', async () => {
    // 1. Employee tra cứu quy định xin nghỉ phép năm
    const resLeavePolicy = await request(app)
        .post('/api/v1/chatbot/ask')
        .set('Authorization', `Bearer ${emp1Token}`)
        .send({ question: 'Quy định xin nghỉ phép năm như thế nào?' });

    assert.equal(resLeavePolicy.status, 200);
    assert.equal(resLeavePolicy.body.data.intent, 'policy_query');
    assert.equal(resLeavePolicy.body.data.data.hasMatch, true);
    assert.ok(Array.isArray(resLeavePolicy.body.data.data.citations));
    assert.ok(resLeavePolicy.body.data.data.citations.length > 0);
    const cit1 = resLeavePolicy.body.data.data.citations[0];
    assert.equal(cit1.document_code, 'QTNP-2026');
    assert.equal(cit1.version, '1.8');
    assert.ok(resLeavePolicy.body.data.answer.includes('Nguồn tham chiếu'));
    assert.ok(resLeavePolicy.body.data.answer.includes('QTNP-2026'));

    // 2. Tra cứu quy định làm thêm giờ OT
    const resOtPolicy = await request(app)
        .post('/api/v1/chatbot/ask')
        .set('Authorization', `Bearer ${emp1Token}`)
        .send({ question: 'Quy định làm thêm giờ OT tính hệ số ra sao?' });

    assert.equal(resOtPolicy.status, 200);
    assert.equal(resOtPolicy.body.data.data.hasMatch, true);
    assert.ok(resOtPolicy.body.data.answer.includes('150%'));
    assert.ok(resOtPolicy.body.data.answer.includes('200%'));
    assert.ok(resOtPolicy.body.data.answer.includes('300%'));

    // 3. Phân quyền tài liệu: Employee hỏi về thẩm quyền duyệt quản lý -> Không trả về DOC-HDQL-2026
    const resEmpMgmtDoc = await request(app)
        .post('/api/v1/chatbot/ask')
        .set('Authorization', `Bearer ${emp1Token}`)
        .send({ question: 'Sổ tay hướng dẫn thẩm quyền duyệt của cán bộ quản lý' });

    assert.equal(resEmpMgmtDoc.status, 200);
    // Employee không có quyền xem DOC-HDQL-2026 nên hasMatch là false
    assert.equal(resEmpMgmtDoc.body.data.data.hasMatch, false);

    // Manager hỏi về thẩm quyền duyệt -> Được phép xem
    const resMgrMgmtDoc = await request(app)
        .post('/api/v1/chatbot/ask')
        .set('Authorization', `Bearer ${mgrToken}`)
        .send({ question: 'Sổ tay hướng dẫn thẩm quyền duyệt của cán bộ quản lý' });

    assert.equal(resMgrMgmtDoc.status, 200);
    assert.equal(resMgrMgmtDoc.body.data.data.hasMatch, true);
    assert.equal(resMgrMgmtDoc.body.data.data.citations[0].document_code, 'HDQL-2026');

    // 4. Câu hỏi nằm ngoài quy định -> Không tự bịa quy định, hướng dẫn liên hệ HR
    const resOutOfScope = await request(app)
        .post('/api/v1/chatbot/ask')
        .set('Authorization', `Bearer ${emp1Token}`)
        .send({ question: 'Quy định nuôi thú cưng tại công ty' });

    assert.equal(resOutOfScope.status, 200);
    assert.equal(resOutOfScope.body.data.data.hasMatch, false);
    assert.ok(resOutOfScope.body.data.answer.includes('chưa tìm thấy quy định cụ thể'));
    assert.ok(resOutOfScope.body.data.answer.includes('liên hệ trực tiếp phòng Nhân sự'));
});

// ==========================================
// GIAI ĐOẠN 5: THAO TÁC NGHIỆP VỤ CÓ XÁC NHẬN VÀ AUDIT LOG
// ==========================================

test('Chatbot Phase 5: Confirmed Business Action workflow with confirmation token and audit logging', async () => {
    // 1. Employee yêu cầu chuẩn bị đơn xin nghỉ phép thiếu thông tin ngày tháng -> Chatbot hỏi lại
    const resMissing = await request(app)
        .post('/api/v1/chatbot/ask')
        .set('Authorization', `Bearer ${emp1Token}`)
        .send({ question: 'Tôi muốn xin nghỉ phép' });

    assert.equal(resMissing.status, 200);
    assert.equal(resMissing.body.data.intent, 'action_draft');
    assert.equal(resMissing.body.data.data.missingInfo, true);
    assert.ok(resMissing.body.data.answer.includes('Ngày bắt đầu, ngày kết thúc và lý do'));

    // 2. Employee cung cấp đủ thông tin -> Chatbot tạo bản nháp AWAITING_CONFIRMATION kèm token
    const resDraft = await request(app)
        .post('/api/v1/chatbot/ask')
        .set('Authorization', `Bearer ${emp1Token}`)
        .send({ question: 'Tôi muốn xin nghỉ phép từ ngày 15/11/2026 đến ngày 16/11/2026 vì việc gia đình' });

    assert.equal(resDraft.status, 200);
    assert.equal(resDraft.body.data.intent, 'action_draft');
    assert.ok(resDraft.body.data.data.actionDraft);
    const draft = resDraft.body.data.data.actionDraft;
    assert.equal(draft.status, 'AWAITING_CONFIRMATION');
    assert.equal(draft.action_type, 'CREATE_LEAVE_REQUEST');
    assert.equal(draft.payload.type, 'Annual');
    assert.ok(draft.confirmation_token);
    assert.ok(resDraft.body.data.answer.includes('Xác nhận gửi đơn'));

    // 3. Người dùng khác (Emp2) cố tình xác nhận token của Emp1 -> BỊ CHẶN 403
    const resHacker = await request(app)
        .post('/api/v1/chatbot/action/confirm')
        .set('Authorization', `Bearer ${emp2Token}`)
        .send({ confirmation_token: draft.confirmation_token });

    assert.equal(resHacker.status, 403);
    assert.ok(resHacker.body.message.includes('không có quyền xác nhận'));

    // 4. Đúng chính chủ (Emp1) bấm xác nhận gửi đơn
    const resConfirm = await request(app)
        .post('/api/v1/chatbot/action/confirm')
        .set('Authorization', `Bearer ${emp1Token}`)
        .send({ confirmation_token: draft.confirmation_token });

    assert.equal(resConfirm.status, 200);
    assert.equal(resConfirm.body.data.status, 'SUBMITTED');

    // 5. Kiểm tra DB: Đơn nghỉ phép phải ở trạng thái Pending (CHƯA ĐƯỢC DUYỆT TỰ ĐỘNG)
    const createdLeave = await LeaveRequest.findById(resConfirm.body.data.data._id);
    assert.ok(createdLeave);
    assert.equal(createdLeave.status, 'Pending');
    assert.equal(createdLeave.reviewed_by, null);

    // 6. Kiểm tra AuditLog: Đã ghi nhận nhật ký kiểm toán thao tác xác nhận
    const auditRecord = await AuditLog.findOne({
        user_id: emp1User._id,
        action: 'CHATBOT_CREATE_LEAVE_REQUEST',
    });
    assert.ok(auditRecord);
    assert.equal(auditRecord.metadata.source, 'CHATBOT_CONFIRMED_ACTION');
});

// ==========================================
// TÍNH NĂNG NÂNG CAO: LỌC ĐA TIÊU CHÍ, MÔ PHỎNG QUYỀN LỢI & CẢNH BÁO QUẢN TRỊ
// ==========================================

test('Chatbot Advanced: Multi-criteria salary filtering works for Admin/HR and is protected by RBAC for Employee', async () => {
    // 1. Admin/HR hỏi đúng câu trong ảnh chụp người dùng: "tìm kiếm những nhân viên hơn 20 triệu"
    const resAdmin = await request(app)
        .post('/api/v1/chatbot/ask')
        .set('Authorization', `Bearer ${adminToken}`)
        .send({ question: 'tìm kiếm những nhân viên hơn 20 triệu' });

    assert.equal(resAdmin.status, 200);
    assert.equal(resAdmin.body.data.intent, 'advanced_filter');
    assert.equal(resAdmin.body.data.data.filterType, 'salary');
    assert.ok(resAdmin.body.data.data.count >= 1);
    assert.ok(resAdmin.body.data.answer.includes('có mức thu nhập'));
    assert.ok(resAdmin.body.data.answer.includes('EMP001'));

    // 2. Employee hỏi cùng câu: "tìm kiếm những nhân viên hơn 20 triệu" -> BỊ CHẶN RBAC BẢO VỆ DỮ LIỆU LƯƠNG
    const resEmp = await request(app)
        .post('/api/v1/chatbot/ask')
        .set('Authorization', `Bearer ${emp1Token}`)
        .send({ question: 'tìm kiếm những nhân viên hơn 20 triệu' });

    assert.equal(resEmp.status, 200);
    assert.equal(resEmp.body.data.provider, 'policy:protected');
    assert.ok(resEmp.body.data.answer.includes('bảo mật dữ liệu tiền lương'));

    // 3. Admin hỏi lọc lương theo khoảng: "lương dưới 16 triệu"
    const resUnder16 = await request(app)
        .post('/api/v1/chatbot/ask')
        .set('Authorization', `Bearer ${adminToken}`)
        .send({ question: 'danh sách nhân viên lương dưới 16 triệu' });

    assert.equal(resUnder16.status, 200);
    assert.equal(resUnder16.body.data.data.filterType, 'salary');
    assert.ok(resUnder16.body.data.data.count >= 1);
    assert.ok(resUnder16.body.data.answer.includes('EMP002'));
});

test('Chatbot Advanced: Tenure, late count, and contract expiry filtering', async () => {
    // 1. Lọc theo thâm niên: "nhân viên làm việc trên 2 năm"
    const resTenure = await request(app)
        .post('/api/v1/chatbot/ask')
        .set('Authorization', `Bearer ${adminToken}`)
        .send({ question: 'nhân viên làm việc trên 2 năm' });

    assert.equal(resTenure.status, 200);
    assert.equal(resTenure.body.data.intent, 'advanced_filter');
    assert.equal(resTenure.body.data.data.filterType, 'tenure');
    assert.ok(resTenure.body.data.data.count >= 1);
    assert.ok(resTenure.body.data.answer.includes('thâm niên làm việc'));

    // 2. Lọc theo đi muộn: "nhân viên đi muộn nhiều hơn 0 lần"
    const resLate = await request(app)
        .post('/api/v1/chatbot/ask')
        .set('Authorization', `Bearer ${adminToken}`)
        .send({ question: 'nhân viên đi muộn nhiều hơn 0 lần' });

    assert.equal(resLate.status, 200);
    assert.equal(resLate.body.data.data.filterType, 'late_count');
    assert.ok(resLate.body.data.data.count >= 1);
    assert.ok(resLate.body.data.answer.includes('Đi muộn'));

    // 3. Lọc hợp đồng sắp hết hạn: "hợp đồng sắp hết hạn trong 30 ngày"
    const resContract = await request(app)
        .post('/api/v1/chatbot/ask')
        .set('Authorization', `Bearer ${adminToken}`)
        .send({ question: 'hợp đồng sắp hết hạn trong 30 ngày' });

    assert.equal(resContract.status, 200);
    assert.equal(resContract.body.data.data.filterType, 'contract_expiry');
    assert.ok(resContract.body.data.data.count >= 1);
    assert.ok(resContract.body.data.answer.includes('Trần Thị B'));
});

test('Chatbot Advanced: Benefits simulation and personal advisory', async () => {
    // 1. Ước tính tiền làm thêm giờ (OT simulation)
    const resOtSim = await request(app)
        .post('/api/v1/chatbot/ask')
        .set('Authorization', `Bearer ${emp1Token}`)
        .send({ question: 'Tháng này tôi làm thêm 10 tiếng ngày chủ nhật thì được bao nhiêu tiền?' });

    assert.equal(resOtSim.status, 200);
    assert.equal(resOtSim.body.data.intent, 'simulate_benefit');
    assert.equal(resOtSim.body.data.data.simulationType, 'overtime');
    assert.equal(resOtSim.body.data.data.rate, 2.0); // Chủ nhật hệ số 200%
    assert.ok(resOtSim.body.data.data.estimatedOtPay > 0);
    assert.ok(resOtSim.body.data.answer.toLowerCase().includes('ước tính thu nhập làm thêm giờ'));
    assert.ok(resOtSim.body.data.answer.includes('QTNP-2026'));

    // 2. Tư vấn số dư phép năm (Leave advisory)
    const resLeaveSim = await request(app)
        .post('/api/v1/chatbot/ask')
        .set('Authorization', `Bearer ${emp1Token}`)
        .send({ question: 'Tôi còn bao nhiêu ngày phép năm, có đủ nghỉ 3 ngày không?' });

    assert.equal(resLeaveSim.status, 200);
    assert.equal(resLeaveSim.body.data.intent, 'simulate_benefit');
    assert.equal(resLeaveSim.body.data.data.simulationType, 'leave_balance');
    assert.ok(resLeaveSim.body.data.data.totalAnnualLeave === 12);
    assert.ok(resLeaveSim.body.data.answer.includes('Tư vấn số dư phép năm'));

    // 3. Phân tích biến động lương giữa các kỳ
    const resVar = await request(app)
        .post('/api/v1/chatbot/ask')
        .set('Authorization', `Bearer ${emp1Token}`)
        .send({ question: 'Tại sao lương tháng này khác tháng trước của tôi?' });

    assert.equal(resVar.status, 200);
    assert.equal(resVar.body.data.intent, 'simulate_benefit');
    assert.equal(resVar.body.data.data.simulationType, 'salary_variance');
    assert.ok(resVar.body.data.answer.includes('Biến động thu nhập cá nhân'));
});

test('Chatbot Advanced: Proactive Management Alerts for Manager & Admin, protected from Employee', async () => {
    // 1. Manager tra cứu cảnh báo quản trị nhân sự
    const resMgr = await request(app)
        .post('/api/v1/chatbot/ask')
        .set('Authorization', `Bearer ${mgrToken}`)
        .send({ question: 'Cảnh báo nhân viên vi phạm chuyên cần và hợp đồng' });

    assert.equal(resMgr.status, 200);
    assert.equal(resMgr.body.data.intent, 'proactive_alerts');
    assert.ok(resMgr.body.data.answer.includes('BÁO CÁO CẢNH BÁO QUẢN TRỊ'));

    // 2. Employee hỏi cảnh báo quản trị -> BỊ CHẶN RBAC
    const resEmp = await request(app)
        .post('/api/v1/chatbot/ask')
        .set('Authorization', `Bearer ${emp1Token}`)
        .send({ question: 'Cảnh báo nhân viên vi phạm chuyên cần' });

    assert.equal(resEmp.status, 200);
    assert.equal(resEmp.body.data.provider, 'policy:protected');
});

test('Chatbot Streaming: /api/v1/chatbot/stream transmits tokens via SSE and enforces RBAC', async () => {
    // 1. Employee tra cứu chấm công cá nhân qua SSE stream
    const resStream = await request(app)
        .post('/api/v1/chatbot/stream')
        .set('Authorization', `Bearer ${emp1Token}`)
        .send({ question: 'Hôm nay tôi đã chấm công chưa?' })
        .expect(200);

    assert.match(resStream.headers['content-type'], /text\/event-stream/i);
    const bodyText = resStream.text;
    assert.ok(bodyText.includes('event: metadata'), 'Must emit metadata event');
    assert.ok(bodyText.includes('event: token'), 'Must emit token event');
    assert.ok(bodyText.includes('event: done'), 'Must emit done event');

    // 2. Employee hỏi dữ liệu của người khác qua SSE -> Phải bị chặn policy:protected
    const resBlocked = await request(app)
        .post('/api/v1/chatbot/stream')
        .set('Authorization', `Bearer ${emp1Token}`)
        .send({ question: 'Lương của sếp là bao nhiêu?' })
        .expect(200);

    assert.match(resBlocked.headers['content-type'], /text\/event-stream/i);
    assert.ok(resBlocked.text.includes('policy:protected'), 'Blocked query must emit policy:protected');
});

// ==========================================
// TRỢ LÝ NÂNG CAO: THỐNG KÊ KHOẢNG NGÀY & VINH DANH XUẤT SẮC
// ==========================================

test('Chatbot Advanced: Relative date range queries (e.g. 10 ngày qua)', async () => {
    // 1. Admin tra cứu những người đi làm muộn trong 10 ngày qua
    const resLate10 = await request(app)
        .post('/api/v1/chatbot/ask')
        .set('Authorization', `Bearer ${adminToken}`)
        .send({ question: 'Thống kê những người đi làm muộn trong 10 ngày qua' });

    assert.equal(resLate10.status, 200);
    assert.equal(resLate10.body.data.intent, 'attendance_stats');
    assert.equal(resLate10.body.data.data.range.type, 'days_range');
    assert.equal(resLate10.body.data.data.range.days, 10);
    assert.equal(resLate10.body.data.data.range.label, '10 ngày qua');
    assert.ok(resLate10.body.data.answer.includes('10 ngày qua'));
});

test('Chatbot Advanced: Outstanding Employees query evaluates multi-dimensional performance and accolades', async () => {
    // 1. Admin tra cứu nhân viên xuất sắc của tháng
    const resAdmin = await request(app)
        .post('/api/v1/chatbot/ask')
        .set('Authorization', `Bearer ${adminToken}`)
        .send({ question: 'Hãy tìm ra những nhân viên xuất sắc của tháng' });

    assert.equal(resAdmin.status, 200);
    assert.equal(resAdmin.body.data.intent, 'outstanding_employees');
    assert.equal(resAdmin.body.data.data.isOutstandingEmployees, true);
    assert.ok(resAdmin.body.data.data.topEmployees.length > 0);
    assert.ok(resAdmin.body.data.answer.includes('BẢNG VINH DANH NHÂN VIÊN XUẤT SẮC'));
    assert.ok(resAdmin.body.data.answer.includes('TOP 1'));

    // 2. Employee xem nhân viên xuất sắc -> nhận được bảng vinh danh và thành tích cá nhân của mình
    const resEmp = await request(app)
        .post('/api/v1/chatbot/ask')
        .set('Authorization', `Bearer ${emp1Token}`)
        .send({ question: 'Top nhân viên xuất sắc tháng này' });

    assert.equal(resEmp.status, 200);
    assert.equal(resEmp.body.data.intent, 'outstanding_employees');
    assert.ok(resEmp.body.data.data.topEmployees.length > 0);
    assert.ok(resEmp.body.data.answer.includes('Thành tích cá nhân của bạn'));

    // 3. Manager xem nhân viên xuất sắc phòng ban mình
    const resMgr = await request(app)
        .post('/api/v1/chatbot/ask')
        .set('Authorization', `Bearer ${mgrToken}`)
        .send({ question: 'Nhân viên xuất sắc nhất tháng này' });

    assert.equal(resMgr.status, 200);
    assert.equal(resMgr.body.data.intent, 'outstanding_employees');
    assert.equal(resMgr.body.data.data.department, 'IT');
});

test('Chatbot Advanced: Department Comparison ranks punctuality and overtime across units', async () => {
    const resCompare = await request(app)
        .post('/api/v1/chatbot/ask')
        .set('Authorization', `Bearer ${adminToken}`)
        .send({ question: 'So sánh tỷ lệ đi muộn giữa các phòng ban' });

    assert.equal(resCompare.status, 200);
    assert.equal(resCompare.body.data.intent, 'department_comparison');
    assert.equal(resCompare.body.data.data.isDepartmentComparison, true);
    assert.ok(resCompare.body.data.data.departments.length > 0);
    assert.ok(resCompare.body.data.answer.includes('BÁO CÁO SO SÁNH & XẾP HẠNG CÁC PHÒNG BAN'));
});
