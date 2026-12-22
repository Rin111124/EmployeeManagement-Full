'use strict';

/**
 * payrollBenchmarkParity.test.js
 * 
 * Kiem thu doi chieu do lech 0 VND voi Bang thuc nghiem mau (Bang 2.4 Bao cao do an):
 * - Luong co ban: 20.000.000 VND (Ky su phan mem)
 * - Cong tieu chuan: 26 cong / 208 gio (100%)
 * - OT ngay thuong: 10 gio x 150% = 1.442.308 VND
 * - OT ngay nghi tuan: 8 gio x 200% = 1.538.462 VND
 * - Phu cap ca dem: 16 gio x 30% = 461.538 VND
 * - Phu cap thoa thuan: 1.500.000 VND (An trua 1M + Xang xe 500k)
 * - Tong thu nhap gop (Gross): 24.942.308 VND
 * - BHXH 8%: 1.600.000 VND
 * - BHYT 1.5%: 300.000 VND
 * - BHTN 1.0%: 200.000 VND
 * - Giam tru ban than: 15.500.000 VND
 * - Thu nhap tinh thue: 861.538 VND
 * - Thue TNCN (5 bac): 43.077 VND
 * - Thuc nhan (Net Salary): 21.799.231 VND (kem giam tru khac / tam ung 1.000.000 VND)
 *                          hoac 22.799.231 VND (thuan tru bao hiem va thue TNCN)
 * - Giai ma tai khoan ngan hang chi tra luong: AES-256-GCM
 */

process.env.NODE_ENV = 'test';
process.env.APP_ENCRYPTION_KEY = '01234567890123456789012345678901';

const test = require('node:test');
const assert = require('node:assert/strict');
const mongoose = require('mongoose');
const { MongoMemoryServer } = require('mongodb-memory-server');

const payrollService = require('../services/payroll.service');
const { Attendance, Contract, Employee, Overtime, Payroll, Shift, Setting } = require('../models');
const { encryptJSON } = require('../utils/cryptoVault');

let mongoServer;

test.before(async () => {
    mongoServer = await MongoMemoryServer.create();
    await mongoose.connect(mongoServer.getUri());
});

test.after(async () => {
    await mongoose.disconnect();
    await mongoServer.stop();
});

test.beforeEach(async () => {
    await Promise.all([
        Attendance.deleteMany({}),
        Contract.deleteMany({}),
        Employee.deleteMany({}),
        Overtime.deleteMany({}),
        Payroll.deleteMany({}),
        Shift.deleteMany({}),
        Setting.deleteMany({}),
    ]);
});

test('PARITY-01: Doi chieu toan dien he thong tinh luong khop 100% Bang thuc nghiem mau 2.4', async () => {
    // 1. Tao nhan vien voi tai khoan ngan hang ma hoa AES-GCM
    const rawAccountNumber = '1903678999888';
    const encryptedAccount = encryptJSON(rawAccountNumber);

    const emp = await Employee.create({
        employee_code: 'SE-BENCHMARK-01',
        full_name: 'Nguyen Van Ky Su',
        date_of_birth: new Date('1995-08-20'),
        gender: 'Male',
        hire_date: new Date('2024-01-01'),
        status: 'Active',
        bank_accounts: [
            {
                bank_name: 'Techcombank',
                account_holder_name: 'NGUYEN VAN KY SU',
                account_number_ciphertext: encryptedAccount,
                is_primary: true,
            },
        ],
    });

    // 2. Tao hop dong lao dong chinh thuc 20.000.000 VND
    await Contract.create({
        employee_id: emp._id,
        type: 'Full-time',
        status: 'Signed',
        start_date: new Date('2026-01-01'),
        end_date: null,
        base_salary: 20_000_000,
        allowances: [
            { name: 'Ăn trưa', amount: 1_000_000 },
            { name: 'Xăng xe', amount: 500_000 },
        ],
    });

    // Tao ca lam viec chuan 8h (break_mins = 0 de tinh tron 8 gio)
    const officeShift = await Shift.create({
        shift_name: 'Ca ngày chuẩn 8h',
        start_time: '08:00',
        end_time: '16:00',
        is_night_shift: false,
        standard_hours: 8,
        break_mins: 0,
    });

    const nightShift = await Shift.create({
        shift_name: 'Ca đêm chuẩn 8h',
        start_time: '22:00',
        end_time: '06:00',
        is_night_shift: true,
        standard_hours: 8,
        break_mins: 0,
    });

    // Danh sach 24 ngay lam viec ca ngay thuong (T2 - T7, tranh Chu nhat 4, 11, 18, 25)
    const dayShiftDates = [
        1, 2, 3,
        5, 6, 7, 8, 9, 10,
        12, 13, 14, 15, 16, 17,
        19, 20, 21, 22, 23, 24,
        26, 27, 28
    ];

    const { ShiftAssignment } = require('../models');

    // 3. Tao 24 ca ngay tieu chuan:
    // - 19 ngay lam viec dung 8 gio (08:00 - 16:00)
    // - 5 ngay lam viec 10 gio (08:00 - 18:00, gom 8h tieu chuan + 2h tang ca ngay thuong)
    const otDayIndices = new Set([5, 6, 7, 8, 9]); // 5 ngay co tang ca 2h
    for (const day of dayShiftDates) {
        const dStr = day < 10 ? `0${day}` : `${day}`;
        const wDate = new Date(`2026-10-${dStr}T00:00:00Z`);
        const isOTDay = otDayIndices.has(day);
        const checkOutHour = isOTDay ? 18 : 16;
        const checkOutUTC = isOTDay ? '11:00:00Z' : '09:00:00Z'; // 18:00 VN hoac 16:00 VN
        const workedHours = isOTDay ? 10 : 8;

        await ShiftAssignment.create({
            employee_id: emp._id,
            shift_id: officeShift._id,
            work_date: wDate,
        });

        await Attendance.create({
            employee_id: emp._id,
            shift_id: officeShift._id,
            work_date: wDate,
            check_in: new Date(`2026-10-${dStr}T01:00:00Z`),  // 08:00 VN
            check_out: new Date(`2026-10-${dStr}T${checkOutUTC}`),
            worked_hours: workedHours,
            review_status: 'verified',
            status: 'CheckedOut',
        });

        // Neu la ngay tang ca, tao ban ghi Overtime duoc duyet 2h
        if (isOTDay) {
            await Overtime.create({
                employee_id: emp._id,
                work_date: wDate,
                hours: 2,
                type: 'Weekday',
                status: 'Approved',
                reason: 'Tang ca phat trien tinh nang sprint',
            });
        }
    }

    // 4. Tao 2 ca dem tieu chuan (22:00 -> 06:00 = 8h / ca, ngay 29 va 30, tong 16 gio dem)
    const nightDates = ['2026-10-29', '2026-10-30'];
    for (const nDate of nightDates) {
        const wDate = new Date(`${nDate}T00:00:00Z`);
        await ShiftAssignment.create({
            employee_id: emp._id,
            shift_id: nightShift._id,
            work_date: wDate,
        });
        await Attendance.create({
            employee_id: emp._id,
            shift_id: nightShift._id,
            work_date: wDate,
            check_in: new Date(`${nDate}T15:00:00Z`),  // 22:00 VN
            check_out: new Date(`${nDate}T23:00:00Z`), // 06:00 VN hom sau (8 tieng)
            worked_hours: 8,
            review_status: 'verified',
            status: 'CheckedOut',
        });
    }

    const weekendShift = await Shift.create({
        shift_name: 'Ca cuối tuần 8h',
        start_time: '08:00',
        end_time: '16:00',
        is_night_shift: false,
        standard_hours: 8,
        break_mins: 0,
    });

    // 5. Lam them gio ngay nghi cuoi tuan: 8 gio OT ban ngay Chu nhat (Ngay 25-10)
    const weekendDate = new Date('2026-10-25T00:00:00Z');
    await ShiftAssignment.create({
        employee_id: emp._id,
        shift_id: weekendShift._id,
        work_date: weekendDate,
    });
    await Attendance.create({
        employee_id: emp._id,
        shift_id: weekendShift._id,
        work_date: weekendDate,
        check_in: new Date('2026-10-25T01:00:00Z'),  // 08:00 VN
        check_out: new Date('2026-10-25T09:00:00Z'), // 16:00 VN (8h ban ngay)
        worked_hours: 8,
        review_status: 'verified',
        status: 'CheckedOut',
    });
    await Overtime.create({
        employee_id: emp._id,
        work_date: weekendDate,
        hours: 8,
        type: 'Weekend',
        status: 'Approved',
        reason: 'Truc van hanh bao tri he thong chu nhat',
    });

    // 7. Chay tinh luong voi thang chuan 26 ngay cong (208 gio), tu dong trich bao hiem & thue TNCN
    // Truong hop co khoan giam tru khac / tam ung: 1.000.000 VND
    const payroll = await payrollService.generatePayroll({
        employee_id: emp._id,
        month: 10,
        year: 2026,
        standard_month_hours: 208, // 26 ngay x 8 gio
        deduction: 1_000_000,       // Tam ung / giam tru thoa thuan
        include_statutory_deductions: true,
        finalize: false,
    }, emp._id);

    // Kiem tra tung con so voi do chinh xac tuyet doi:
    // 1. Luong co ban
    assert.equal(payroll.basic_salary, 20_000_000, 'Luong co ban phai dat 20.000.000 VND');

    // 2. Phu cap thoa thuan (an trua + xang xe)
    assert.equal(payroll.allowance, 1_500_000, 'Phu cap thoa thuan phai dat 1.500.000 VND');

    // 3. Lam them gio (OT)
    // 10h OT ngay thuong (1.442.308) + 8h OT cuoi tuan (1.538.462) = 2.980.770 VND
    assert.equal(payroll.overtime_salary, 2_980_770, 'Tong luong OT phai dat 2.980.770 VND');

    // 4. Phu cap ca dem (16h dem x 30%)
    assert.equal(payroll.night_allowance, 461_538, 'Phu cap ca dem 30% phai bang 461.538 VND');

    // 5. Tong thu nhap gop (Gross Salary)
    assert.equal(payroll.gross_salary, 24_942_308, 'Tong Gross Salary phai dung 24.942.308 VND');

    // 6. Trich nop Bao hiem bat buoc
    const details = payroll.calculation_details;
    assert.equal(details.statutory_insurance.social_insurance, 1_600_000, 'BHXH 8% phai la 1.600.000 VND');
    assert.equal(details.statutory_insurance.health_insurance, 300_000, 'BHYT 1.5% phai la 300.000 VND');
    assert.equal(details.statutory_insurance.unemployment_insurance, 200_000, 'BHTN 1.0% phai la 200.000 VND');
    assert.equal(details.statutory_insurance.total_insurance, 2_100_000, 'Tong bao hiem phai la 2.100.000 VND');

    // 7. Thue Thu nhap Ca nhan (TNCN)
    assert.equal(details.pit_tax.taxable_income, 18_461_538, 'Thu nhap chiu thue phai la 18.461.538 VND');
    assert.equal(details.pit_tax.assessable_income, 861_538, 'Thu nhap tinh thue phai la 861.538 VND');
    assert.equal(details.pit_tax.pit_amount, 43_077, 'Thue TNCN luy tien 5 bac phai la 43.077 VND');

    // 8. Tong cac khoan giam tru & Thuc nhan (Net Salary)
    // Tong giam tru = 2.100.000 (BH) + 43.077 (Thue) + 1.000.000 (Tam ung) = 3.143.077 VND
    assert.equal(payroll.deduction, 3_143_077, 'Tong cac khoan giam tru phai la 3.143.077 VND');
    assert.equal(payroll.net_salary, 21_799_231, 'Thuc nhan (Net Salary) phai bang chinh xac 21.799.231 VND');

    // 9. Bao mat thong tin ngan hang (AES-GCM Decryption)
    assert.ok(details.bank_payout, 'Phai co thong tin chi tra ngan hang');
    assert.equal(details.bank_payout.encryption_algorithm, 'AES-256-GCM');
    assert.equal(details.bank_payout.account_number_decrypted, undefined);
    assert.equal(details.bank_payout.account_number_masked, '****' + rawAccountNumber.slice(-4));
    const stored = await mongoose.connection.db.collection('payroll').findOne({ _id: payroll._id });
    assert.ok(!JSON.stringify(stored).includes(rawAccountNumber));
    assert.equal(details.bank_payout.payout_amount, 21_799_231, 'So tien chi tra ngan hang phai khop Net');
});

test('PARITY-02: Tinh luong voi thuan giam tru Luat dinh (Khong co tam ung/khau tru ngoai)', async () => {
    const rawAccountNumber = '1903678999888';
    const encryptedAccount = encryptJSON(rawAccountNumber);

    const emp = await Employee.create({
        employee_code: 'SE-BENCHMARK-02',
        full_name: 'Nguyen Van Ky Su Standard',
        date_of_birth: new Date('1995-08-20'),
        gender: 'Male',
        hire_date: new Date('2024-01-01'),
        status: 'Active',
        bank_accounts: [
            {
                bank_name: 'Techcombank',
                account_number_ciphertext: encryptedAccount,
                is_primary: true,
            },
        ],
    });

    await Contract.create({
        employee_id: emp._id,
        type: 'Full-time',
        status: 'Signed',
        start_date: new Date('2026-01-01'),
        end_date: null,
        base_salary: 20_000_000,
        allowances: [
            { name: 'Ăn trưa', amount: 1_000_000 },
            { name: 'Xăng xe', amount: 500_000 },
        ],
    });

    const officeShift = await Shift.create({
        shift_name: 'Ca ngày chuẩn 8h',
        start_time: '08:00',
        end_time: '16:00',
        is_night_shift: false,
        standard_hours: 8,
        break_mins: 0,
    });

    const nightShift = await Shift.create({
        shift_name: 'Ca đêm chuẩn 8h',
        start_time: '22:00',
        end_time: '06:00',
        is_night_shift: true,
        standard_hours: 8,
        break_mins: 0,
    });

    const weekendShift = await Shift.create({
        shift_name: 'Ca cuối tuần 8h',
        start_time: '08:00',
        end_time: '16:00',
        is_night_shift: false,
        standard_hours: 8,
        break_mins: 0,
    });

    const dayShiftDates = [
        1, 2, 3,
        5, 6, 7, 8, 9, 10,
        12, 13, 14, 15, 16, 17,
        19, 20, 21, 22, 23, 24,
        26, 27, 28
    ];

    const { ShiftAssignment } = require('../models');

    const otDayIndices = new Set([5, 6, 7, 8, 9]);
    for (const day of dayShiftDates) {
        const dStr = day < 10 ? `0${day}` : `${day}`;
        const wDate = new Date(`2026-10-${dStr}T00:00:00Z`);
        const isOTDay = otDayIndices.has(day);
        const checkOutUTC = isOTDay ? '11:00:00Z' : '09:00:00Z';
        const workedHours = isOTDay ? 10 : 8;

        await ShiftAssignment.create({
            employee_id: emp._id,
            shift_id: officeShift._id,
            work_date: wDate,
        });

        await Attendance.create({
            employee_id: emp._id,
            shift_id: officeShift._id,
            work_date: wDate,
            check_in: new Date(`2026-10-${dStr}T01:00:00Z`),
            check_out: new Date(`2026-10-${dStr}T${checkOutUTC}`),
            worked_hours: workedHours,
            review_status: 'verified',
            status: 'CheckedOut',
        });

        if (isOTDay) {
            await Overtime.create({
                employee_id: emp._id,
                work_date: wDate,
                hours: 2,
                type: 'Weekday',
                status: 'Approved',
                reason: 'Tang ca phat trien tinh nang sprint',
            });
        }
    }

    const nightDates = ['2026-10-29', '2026-10-30'];
    for (const nDate of nightDates) {
        const wDate = new Date(`${nDate}T00:00:00Z`);
        await ShiftAssignment.create({
            employee_id: emp._id,
            shift_id: nightShift._id,
            work_date: wDate,
        });
        await Attendance.create({
            employee_id: emp._id,
            shift_id: nightShift._id,
            work_date: wDate,
            check_in: new Date(`${nDate}T15:00:00Z`),
            check_out: new Date(`${nDate}T23:00:00Z`),
            worked_hours: 8,
            review_status: 'verified',
            status: 'CheckedOut',
        });
    }

    const weekendDate = new Date('2026-10-25T00:00:00Z');
    await ShiftAssignment.create({
        employee_id: emp._id,
        shift_id: weekendShift._id,
        work_date: weekendDate,
    });
    await Attendance.create({
        employee_id: emp._id,
        shift_id: weekendShift._id,
        work_date: weekendDate,
        check_in: new Date('2026-10-25T01:00:00Z'),
        check_out: new Date('2026-10-25T09:00:00Z'),
        worked_hours: 8,
        review_status: 'verified',
        status: 'CheckedOut',
    });
    await Overtime.create({
        employee_id: emp._id,
        work_date: weekendDate,
        hours: 8,
        type: 'Weekend',
        status: 'Approved',
        reason: 'Truc van hanh bao tri he thong chu nhat',
    });

    // Tinh luong khong co khoan giam tru khac (deduction = 0)
    const payroll = await payrollService.generatePayroll({
        employee_id: emp._id,
        month: 10,
        year: 2026,
        standard_month_hours: 208,
        include_statutory_deductions: true,
        finalize: false,
    }, emp._id);

    assert.equal(payroll.basic_salary, 20_000_000);
    assert.equal(payroll.allowance, 1_500_000);
    assert.equal(payroll.overtime_salary, 2_980_770);
    assert.equal(payroll.night_allowance, 461_538);
    assert.equal(payroll.gross_salary, 24_942_308);

    // Thuan giam tru luat dinh: BHXH (2.1M) + Thue TNCN (43.077) = 2.143.077 VND
    assert.equal(payroll.deduction, 2_143_077);
    // Thuc nhan (Net Salary): 24.942.308 - 2.143.077 = 22.799.231 VND
    assert.equal(payroll.net_salary, 22_799_231);
    assert.equal(payroll.calculation_details.bank_payout.payout_amount, 22_799_231);
});
