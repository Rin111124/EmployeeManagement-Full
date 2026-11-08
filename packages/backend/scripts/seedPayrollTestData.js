/**
 * Script seed dữ liệu mẫu kiểm tra Payroll Engine cho Tháng 10/2026
 * Tuân thủ Bộ luật Lao động Việt Nam 2019
 */
const mongoose = require('mongoose');
const {
    Employee,
    Contract,
    Shift,
    ShiftAssignment,
    Attendance,
    Overtime,
    Payroll,
    User,
} = require('../models');
const payrollService = require('../services/payroll.service');
const { REQUEST_STATUS } = require('../constants/workflow');

const MONGO_URI = process.env.MONGODB_URI || 'mongodb://127.0.0.1:27017/employee_management';

// Danh sách 22 ngày làm việc thường trong tháng 10/2026 (Thứ 2 - Thứ 6)
const OCT_2026_WEEKDAYS = [
    1, 2, // Thu, Fri
    5, 6, 7, 8, 9, // Mon - Fri
    12, 13, 14, 15, 16, // Mon - Fri
    19, 20, 21, 22, 23, // Mon - Fri
    26, 27, 28, 29, 30, // Mon - Fri
];

function utcMidnight(day, month = 10, year = 2026) {
    return new Date(Date.UTC(year, month - 1, day, 0, 0, 0, 0));
}

function utcTime(day, hourVN, minuteVN = 0, month = 10, year = 2026) {
    // VN = UTC+7 => UTC = VN - 7
    let utcHour = hourVN - 7;
    let utcDay = day;
    if (utcHour < 0) {
        utcHour += 24;
        utcDay -= 1;
    }
    return new Date(Date.UTC(year, month - 1, utcDay, utcHour, minuteVN, 0, 0));
}

async function runSeed() {
    if (['production', 'staging'].includes(process.env.NODE_ENV)) {
        throw new Error('Seed scripts with mock data or test payrolls are strictly prohibited in production or staging environments.');
    }
    console.log('Connecting to MongoDB at', MONGO_URI);
    await mongoose.connect(MONGO_URI);
    console.log('MongoDB connected successfully.');

    // Tìm admin user làm actor
    let admin = await User.findOne({ username: 'admin' });
    if (!admin) {
        admin = await User.findOne();
    }
    const actorId = admin?._id || new mongoose.Types.ObjectId();

    // 1. Tạo hoặc lấy các Ca làm việc (Shifts) chuẩn
    let officeShift = await Shift.findOne({ shift_name: 'Standard Office Shift' });
    if (!officeShift) {
        officeShift = await Shift.create({
            shift_name: 'Standard Office Shift',
            start_time: '08:00',
            end_time: '17:00',
            is_night_shift: false,
            standard_hours: 8,
            break_mins: 60,
            min_work_mins_for_break: 240,
        });
    }

    let testNightShift = await Shift.findOne({ shift_name: 'Test 8H Night Shift' });
    if (!testNightShift) {
        testNightShift = await Shift.create({
            shift_name: 'Test 8H Night Shift',
            start_time: '22:00',
            end_time: '06:00',
            is_night_shift: true,
            standard_hours: 8,
            break_mins: 0,
            min_work_mins_for_break: 240,
        });
    }

    let testWeekendShift = await Shift.findOne({ shift_name: 'Test Weekend Shift' });
    if (!testWeekendShift) {
        testWeekendShift = await Shift.create({
            shift_name: 'Test Weekend Shift',
            start_time: '08:00',
            end_time: '16:00',
            is_night_shift: false,
            standard_hours: 8,
            break_mins: 0,
            min_work_mins_for_break: 240,
        });
    }

    const testScenarios = [
        {
            code: 'PAY01',
            name: 'Nguyễn Văn Chuẩn',
            role: 'Kỹ sư phần mềm',
            dept: 'Phòng Kỹ thuật',
            scenario: 'Ca ngày chuẩn 8h x 22 ngày (Normal 1.0x, 0 OT)',
            baseSalary: 17600000,
            allowance: 1000000,
            contractStart: new Date('2026-01-01'),
            deduction: 0,
            buildData: async (emp) => {
                // 22 ngày làm việc ca ngày chuẩn
                for (const d of OCT_2026_WEEKDAYS) {
                    const wDate = utcMidnight(d);
                    await ShiftAssignment.create({ employee_id: emp._id, shift_id: officeShift._id, work_date: wDate });
                    await Attendance.create({
                        employee_id: emp._id,
                        shift_id: officeShift._id,
                        work_date: wDate,
                        check_in: utcTime(d, 8, 0),
                        check_out: utcTime(d, 17, 0),
                        worked_hours: 8,
                        status: 'CheckedOut',
                    });
                }
            },
        },
        {
            code: 'PAY02',
            name: 'Trần Văn Tăng Ca',
            role: 'Chuyên viên kiểm thử',
            dept: 'Phòng Kỹ thuật',
            scenario: 'Tăng ca ngày thường 20h có duyệt (Normal OT 1.5x)',
            baseSalary: 17600000,
            allowance: 1000000,
            contractStart: new Date('2026-01-01'),
            deduction: 0,
            buildData: async (emp) => {
                // 12 ngày 8h, 10 ngày 10h (có 2h OT/ngày)
                for (let i = 0; i < OCT_2026_WEEKDAYS.length; i++) {
                    const d = OCT_2026_WEEKDAYS[i];
                    const wDate = utcMidnight(d);
                    const isOTDay = i < 10; // 10 ngày đầu có OT
                    const checkOutTime = isOTDay ? utcTime(d, 19, 0) : utcTime(d, 17, 0);
                    const workedHrs = isOTDay ? 10 : 8;

                    await ShiftAssignment.create({ employee_id: emp._id, shift_id: officeShift._id, work_date: wDate });
                    await Attendance.create({
                        employee_id: emp._id,
                        shift_id: officeShift._id,
                        work_date: wDate,
                        check_in: utcTime(d, 8, 0),
                        check_out: checkOutTime,
                        worked_hours: workedHrs,
                        ot_hours: isOTDay ? 2 : 0,
                        status: 'CheckedOut',
                    });

                    if (isOTDay) {
                        await Overtime.create({
                            employee_id: emp._id,
                            work_date: wDate,
                            hours: 2,
                            type: 'Weekday',
                            status: REQUEST_STATUS.APPROVED,
                            reason: 'Tăng ca kiểm thử release định kỳ',
                            reviewed_by: actorId,
                            reviewed_at: new Date(),
                        });
                    }
                }
            },
        },
        {
            code: 'PAY03',
            name: 'Lê Văn Chặn Lậu',
            role: 'Nhân viên dữ liệu',
            dept: 'Phòng Vận hành',
            scenario: 'Làm thêm muộn nhưng KHÔNG duyệt OT (Strict OT Guard)',
            baseSalary: 17600000,
            allowance: 1000000,
            contractStart: new Date('2026-01-01'),
            deduction: 0,
            buildData: async (emp) => {
                // 12 ngày 8h, 10 ngày checkout muộn 19:00 nhưng KHÔNG duyệt OT
                for (let i = 0; i < OCT_2026_WEEKDAYS.length; i++) {
                    const d = OCT_2026_WEEKDAYS[i];
                    const wDate = utcMidnight(d);
                    const isLateDay = i < 10;
                    const checkOutTime = isLateDay ? utcTime(d, 19, 0) : utcTime(d, 17, 0);

                    await ShiftAssignment.create({ employee_id: emp._id, shift_id: officeShift._id, work_date: wDate });
                    await Attendance.create({
                        employee_id: emp._id,
                        shift_id: officeShift._id,
                        work_date: wDate,
                        check_in: utcTime(d, 8, 0),
                        check_out: checkOutTime,
                        worked_hours: isLateDay ? 10 : 8,
                        status: 'CheckedOut',
                    });
                    // KHÔNG tạo đơn Overtime Approved nào!
                }
            },
        },
        {
            code: 'PAY04',
            name: 'Phạm Thị Ca Đêm',
            role: 'Vận hành hệ thống ca đêm',
            dept: 'Phòng Hạ tầng',
            scenario: 'Ca đêm chuẩn 22:00 - 06:00 (Night normal 1.3x)',
            baseSalary: 17600000,
            allowance: 1000000,
            contractStart: new Date('2026-01-01'),
            deduction: 0,
            buildData: async (emp) => {
                // 22 ngày làm việc ca đêm
                for (const d of OCT_2026_WEEKDAYS) {
                    const wDate = utcMidnight(d);
                    await ShiftAssignment.create({ employee_id: emp._id, shift_id: testNightShift._id, work_date: wDate });
                    await Attendance.create({
                        employee_id: emp._id,
                        shift_id: testNightShift._id,
                        work_date: wDate,
                        check_in: utcTime(d, 22, 0),
                        check_out: utcTime(d + 1, 6, 0), // 06:00 sáng hôm sau
                        worked_hours: 8,
                        status: 'CheckedOut',
                    });
                }
            },
        },
        {
            code: 'PAY05',
            name: 'Hoàng Văn Tăng Đêm',
            role: 'Kỹ sư trực sự cố',
            dept: 'Phòng Kỹ thuật',
            scenario: 'Tăng ca kéo dài sang đêm ngày thường (Night OT 2.0x)',
            baseSalary: 17600000,
            allowance: 1000000,
            contractStart: new Date('2026-01-01'),
            deduction: 0,
            buildData: async (emp) => {
                // 18 ngày 8h bình thường, 4 ngày làm việc từ 08:00 - 23:00 (14h công: 8h thường, 5h OT ngày 1.5x, 1h OT đêm 2.0x)
                for (let i = 0; i < OCT_2026_WEEKDAYS.length; i++) {
                    const d = OCT_2026_WEEKDAYS[i];
                    const wDate = utcMidnight(d);
                    const isLongDay = i < 4; // 4 ngày trực OT đêm
                    const checkOutTime = isLongDay ? utcTime(d, 23, 0) : utcTime(d, 17, 0);
                    const workedHrs = isLongDay ? 14 : 8;

                    await ShiftAssignment.create({ employee_id: emp._id, shift_id: officeShift._id, work_date: wDate });
                    await Attendance.create({
                        employee_id: emp._id,
                        shift_id: officeShift._id,
                        work_date: wDate,
                        check_in: utcTime(d, 8, 0),
                        check_out: checkOutTime,
                        worked_hours: workedHrs,
                        ot_hours: isLongDay ? 6 : 0,
                        status: 'CheckedOut',
                    });

                    if (isLongDay) {
                        await Overtime.create({
                            employee_id: emp._id,
                            work_date: wDate,
                            hours: 6, // 6h OT approved
                            type: 'Weekday',
                            status: REQUEST_STATUS.APPROVED,
                            reason: 'Xử lý sự cố hạ tầng khẩn cấp ban đêm',
                            reviewed_by: actorId,
                            reviewed_at: new Date(),
                        });
                    }
                }
            },
        },
        {
            code: 'PAY06',
            name: 'Vũ Văn Nghỉ Tuần',
            role: 'Kỹ sư bảo trì cuối tuần',
            dept: 'Phòng Kỹ thuật',
            scenario: 'Tăng ca ngày nghỉ hằng tuần (Weekend Day OT 2.0x)',
            baseSalary: 17600000,
            allowance: 1000000,
            contractStart: new Date('2026-01-01'),
            deduction: 0,
            buildData: async (emp) => {
                // 22 ngày thường đủ (176h)
                for (const d of OCT_2026_WEEKDAYS) {
                    const wDate = utcMidnight(d);
                    await ShiftAssignment.create({ employee_id: emp._id, shift_id: officeShift._id, work_date: wDate });
                    await Attendance.create({
                        employee_id: emp._id,
                        shift_id: officeShift._id,
                        work_date: wDate,
                        check_in: utcTime(d, 8, 0),
                        check_out: utcTime(d, 17, 0),
                        worked_hours: 8,
                        status: 'CheckedOut',
                    });
                }

                // 2 ngày Chủ Nhật: 04/10 và 11/10
                for (const sunDay of [4, 11]) {
                    const sunDate = utcMidnight(sunDay);
                    await ShiftAssignment.create({ employee_id: emp._id, shift_id: testWeekendShift._id, work_date: sunDate });
                    await Attendance.create({
                        employee_id: emp._id,
                        shift_id: testWeekendShift._id,
                        work_date: sunDate,
                        check_in: utcTime(sunDay, 8, 0),
                        check_out: utcTime(sunDay, 16, 0),
                        worked_hours: 8,
                        status: 'CheckedOut',
                    });
                    await Overtime.create({
                        employee_id: emp._id,
                        work_date: sunDate,
                        hours: 8,
                        type: 'Weekend',
                        status: REQUEST_STATUS.APPROVED,
                        reason: 'Bảo trì máy chủ định kỳ Chủ Nhật',
                        reviewed_by: actorId,
                        reviewed_at: new Date(),
                    });
                }
            },
        },
        {
            code: 'PAY07',
            name: 'Đỗ Thị Đêm Cuối Tuần',
            role: 'Trực ca an ninh mạng',
            dept: 'Phòng An ninh',
            scenario: 'Tăng ca đêm ngày nghỉ cuối tuần (Weekend Night OT 2.7x)',
            baseSalary: 17600000,
            allowance: 1000000,
            contractStart: new Date('2026-01-01'),
            deduction: 0,
            buildData: async (emp) => {
                // 22 ngày thường đủ (176h)
                for (const d of OCT_2026_WEEKDAYS) {
                    const wDate = utcMidnight(d);
                    await ShiftAssignment.create({ employee_id: emp._id, shift_id: officeShift._id, work_date: wDate });
                    await Attendance.create({
                        employee_id: emp._id,
                        shift_id: officeShift._id,
                        work_date: wDate,
                        check_in: utcTime(d, 8, 0),
                        check_out: utcTime(d, 17, 0),
                        worked_hours: 8,
                        status: 'CheckedOut',
                    });
                }

                // 2 đêm Chủ Nhật: 04/10 và 11/10 (22:00 - 06:00 sáng thứ Hai)
                for (const sunDay of [4, 11]) {
                    const sunDate = utcMidnight(sunDay);
                    await ShiftAssignment.create({ employee_id: emp._id, shift_id: testNightShift._id, work_date: sunDate });
                    await Attendance.create({
                        employee_id: emp._id,
                        shift_id: testNightShift._id,
                        work_date: sunDate,
                        check_in: utcTime(sunDay, 22, 0),
                        check_out: utcTime(sunDay + 1, 6, 0),
                        worked_hours: 8,
                        status: 'CheckedOut',
                    });
                    await Overtime.create({
                        employee_id: emp._id,
                        work_date: sunDate,
                        hours: 8,
                        type: 'Weekend',
                        status: REQUEST_STATUS.APPROVED,
                        reason: 'Trực bảo mật SOC đêm Chủ Nhật',
                        reviewed_by: actorId,
                        reviewed_at: new Date(),
                    });
                }
            },
        },
        {
            code: 'PAY08',
            name: 'Bùi Văn Ngày Lễ',
            role: 'Trực hạ tầng ngày Lễ',
            dept: 'Phòng Vận hành',
            scenario: 'Làm thêm ngày Lễ/Tết (Holiday OT 3.0x)',
            baseSalary: 17600000,
            allowance: 1000000,
            contractStart: new Date('2026-01-01'),
            deduction: 0,
            buildData: async (emp) => {
                // 22 ngày thường đủ (176h)
                for (const d of OCT_2026_WEEKDAYS) {
                    const wDate = utcMidnight(d);
                    await ShiftAssignment.create({ employee_id: emp._id, shift_id: officeShift._id, work_date: wDate });
                    await Attendance.create({
                        employee_id: emp._id,
                        shift_id: officeShift._id,
                        work_date: wDate,
                        check_in: utcTime(d, 8, 0),
                        check_out: utcTime(d, 17, 0),
                        worked_hours: 8,
                        status: 'CheckedOut',
                    });
                }

                // 1 ngày lễ kỷ niệm: 10/10 (Thứ 7)
                const holidayDate = utcMidnight(10);
                await ShiftAssignment.create({ employee_id: emp._id, shift_id: testWeekendShift._id, work_date: holidayDate });
                await Attendance.create({
                    employee_id: emp._id,
                    shift_id: testWeekendShift._id,
                    work_date: holidayDate,
                    check_in: utcTime(10, 8, 0),
                    check_out: utcTime(10, 16, 0),
                    worked_hours: 8,
                    status: 'CheckedOut',
                });
                await Overtime.create({
                    employee_id: emp._id,
                    work_date: holidayDate,
                    hours: 8,
                    type: 'Holiday',
                    status: REQUEST_STATUS.APPROVED,
                    reason: 'Trực trung tâm dữ liệu ngày Lễ Giải phóng Thủ đô',
                    reviewed_by: actorId,
                    reviewed_at: new Date(),
                });
            },
        },
        {
            code: 'PAY09',
            name: 'Đinh Thị Giữa Tháng',
            role: 'Chuyên viên Nhân sự mới',
            dept: 'Phòng Nhân sự',
            scenario: 'Hợp đồng bắt đầu giữa tháng (Prorated Contract 16/10/2026)',
            baseSalary: 17600000,
            allowance: 1000000,
            contractStart: new Date('2026-10-16T00:00:00.000Z'), // Bắt đầu từ 16/10/2026
            deduction: 0,
            buildData: async (emp) => {
                // Chỉ đi làm từ ngày 16/10 trở đi: các ngày 16, 19, 20, 21, 22, 23, 26, 27, 28, 29, 30 (11 ngày = 88h)
                const daysAfter16 = OCT_2026_WEEKDAYS.filter(d => d >= 16);
                for (const d of daysAfter16) {
                    const wDate = utcMidnight(d);
                    await ShiftAssignment.create({ employee_id: emp._id, shift_id: officeShift._id, work_date: wDate });
                    await Attendance.create({
                        employee_id: emp._id,
                        shift_id: officeShift._id,
                        work_date: wDate,
                        check_in: utcTime(d, 8, 0),
                        check_out: utcTime(d, 17, 0),
                        worked_hours: 8,
                        status: 'CheckedOut',
                    });
                }
            },
        },
        {
            code: 'PAY10',
            name: 'Ngô Văn Vi Phạm',
            role: 'Nhân viên kinh doanh',
            dept: 'Phòng Kinh doanh',
            scenario: 'Nghỉ không phép 6 ngày & khấu trừ phạt vi phạm 1,500,000đ',
            baseSalary: 17600000,
            allowance: 1000000,
            contractStart: new Date('2026-01-01'),
            deduction: 1500000, // Khấu trừ kỷ luật
            buildData: async (emp) => {
                // Đi làm 16/22 ngày (nghỉ 6 ngày đầu tháng)
                const daysWorked = OCT_2026_WEEKDAYS.slice(6); // 16 ngày
                for (const d of daysWorked) {
                    const wDate = utcMidnight(d);
                    await ShiftAssignment.create({ employee_id: emp._id, shift_id: officeShift._id, work_date: wDate });
                    await Attendance.create({
                        employee_id: emp._id,
                        shift_id: officeShift._id,
                        work_date: wDate,
                        check_in: utcTime(d, 8, 0),
                        check_out: utcTime(d, 17, 0),
                        worked_hours: 8,
                        status: 'CheckedOut',
                    });
                }
            },
        },
    ];

    console.log(`\n=================== SEEDING 10 TEST SCENARIOS ===================`);

    const results = [];

    for (const item of testScenarios) {
        console.log(`\n[${item.code}] Processing: ${item.name} (${item.scenario})...`);

        // Tìm hoặc tạo nhân viên
        let emp = await Employee.findOne({ employee_code: item.code });
        if (!emp) {
            emp = await Employee.create({
                employee_code: item.code,
                full_name: item.name,
                date_of_birth: new Date('1995-05-15'),
                gender: item.name.includes('Thị') ? 'Female' : 'Male',
                hire_date: item.contractStart,
                position: item.role,
                department: item.dept,
                status: 'Active',
                contact: {
                    phone: '0987654321',
                    email: `${item.code.toLowerCase()}@company.vn`,
                },
            });
            console.log(`  -> Created employee ${item.code} (${emp._id})`);
        } else {
            // Update info
            emp.full_name = item.name;
            emp.position = item.role;
            emp.department = item.dept;
            emp.hire_date = item.contractStart;
            await emp.save();
            console.log(`  -> Found existing employee ${item.code} (${emp._id})`);
        }

        // Xóa dữ liệu cũ của nhân viên test này trong tháng 10/2026
        const monthStart = new Date('2026-10-01T00:00:00.000Z');
        const monthEnd = new Date('2026-10-31T23:59:59.999Z');

        await Contract.deleteMany({ employee_id: emp._id });
        await Attendance.deleteMany({ employee_id: emp._id, work_date: { $gte: monthStart, $lte: monthEnd } });
        await Overtime.deleteMany({ employee_id: emp._id, work_date: { $gte: monthStart, $lte: monthEnd } });
        await ShiftAssignment.deleteMany({ employee_id: emp._id, work_date: { $gte: monthStart, $lte: monthEnd } });
        await Payroll.deleteMany({ employee_id: emp._id, month: 10, year: 2026 });

        // Tạo hợp đồng
        const contract = await Contract.create({
            employee_id: emp._id,
            type: 'Full-time',
            start_date: item.contractStart,
            end_date: null,
            base_salary: item.baseSalary,
            allowances: item.allowance > 0 ? [{ name: 'Phụ cấp ăn trưa', amount: item.allowance }] : [],
            status: 'Approved',
        });
        console.log(`  -> Contract created: ${contract.base_salary.toLocaleString()} VND (Start: ${item.contractStart.toISOString().split('T')[0]})`);

        // Tạo công & OT
        await item.buildData(emp);

        // Chạy engine tính lương
        const payroll = await payrollService.generatePayroll(
            {
                employee_id: emp._id,
                month: 10,
                year: 2026,
                deduction: item.deduction,
                standard_month_hours: 176,
                finalize: false,
            },
            actorId
        );

        console.log(`  -> Payroll generated: Basic=${payroll.basic_salary.toLocaleString()}đ, OT=${payroll.overtime_salary.toLocaleString()}đ, Allowance=${payroll.allowance.toLocaleString()}đ, Deduction=${payroll.deduction.toLocaleString()}đ, NET=${payroll.net_salary.toLocaleString()}đ`);

        results.push({
            code: item.code,
            name: item.name,
            scenario: item.scenario,
            totalWorkHours: payroll.total_work_hours,
            totalOTHours: payroll.total_overtime_hours,
            basicSalary: payroll.basic_salary,
            otSalary: payroll.overtime_salary,
            allowance: payroll.allowance,
            deduction: payroll.deduction,
            netSalary: payroll.net_salary,
            breakdown: payroll.calculation_details.engine_breakdown || [],
        });
    }

    console.log(`\n=================== BẢNG TỔNG HỢP KIỂM THỬ PAYROLL ENGINE (THÁNG 10/2026) ===================\n`);
    console.table(
        results.map(r => ({
            Mã: r.code,
            'Tên nhân viên': r.name,
            'Tổng giờ': r.totalWorkHours,
            'Giờ OT': r.totalOTHours,
            'Lương cơ bản': r.basicSalary.toLocaleString('vi-VN') + ' đ',
            'Lương OT': r.otSalary.toLocaleString('vi-VN') + ' đ',
            'Phụ cấp': r.allowance.toLocaleString('vi-VN') + ' đ',
            'Khấu trừ': r.deduction.toLocaleString('vi-VN') + ' đ',
            'Thực lĩnh': r.netSalary.toLocaleString('vi-VN') + ' đ',
        }))
    );

    console.log('\nChi tiết phân bổ (Breakdown) theo Bộ luật Lao động:');
    results.forEach(r => {
        console.log(`\n[${r.code}] ${r.name} - ${r.scenario}:`);
        if (r.breakdown.length === 0) {
            console.log('   (Không có ca làm việc nào)');
        } else {
            r.breakdown.forEach(b => {
                console.log(`   - ${b.category.padEnd(22)}: ${b.hours}h x ${b.multiplier} = ${b.amount.toLocaleString('vi-VN')} đ (${b.description})`);
            });
        }
    });

    console.log('\nSeed dữ liệu mẫu kiểm thử Payroll Engine hoàn tất thành công!');
    process.exit(0);
}

runSeed().catch(err => {
    console.error('Lỗi khi seed dữ liệu:', err);
    process.exit(1);
});
