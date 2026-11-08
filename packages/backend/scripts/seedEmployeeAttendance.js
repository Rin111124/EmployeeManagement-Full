/**
 * seedEmployeeAttendance.js
 *
 * Tiện ích tạo dữ liệu chấm công và phân ca mẫu cho nhân viên theo hợp đồng đã ký
 * để kiểm thử tính năng tính lương (Payroll Engine).
 *
 * Sử dụng:
 *   node scripts/seedEmployeeAttendance.js [--code=EMP001] [--month=10] [--year=2026] [--mode=full|partial|with-ot] [--clear]
 */
const mongoose = require('mongoose');
const {
    Attendance,
    Contract,
    Employee,
    Overtime,
    Payroll,
    Shift,
    ShiftAssignment,
} = require('../models');
const { REQUEST_STATUS } = require('../constants/workflow');
const payrollService = require('../services/payroll.service');

function parseArgs() {
    const args = process.argv.slice(2);
    const options = {
        code: 'EMP001',
        month: 10,
        year: 2026,
        mode: 'full', // 'full' (đủ 176h chuẩn + 2h OT), 'partial' (15 ngày công), 'perfect' (đúng 176h không OT)
        clear: true,
    };

    args.forEach((arg) => {
        if (arg.startsWith('--code=')) options.code = arg.split('=')[1].trim();
        else if (arg.startsWith('--month=')) options.month = parseInt(arg.split('=')[1], 10);
        else if (arg.startsWith('--year=')) options.year = parseInt(arg.split('=')[1], 10);
        else if (arg.startsWith('--mode=')) options.mode = arg.split('=')[1].trim();
        else if (arg === '--clear') options.clear = true;
        else if (arg === '--no-clear') options.clear = false;
    });

    return options;
}

function getDaysInMonth(year, month) {
    return new Date(Date.UTC(year, month, 0)).getUTCDate();
}

async function seedAttendance() {
    if (['production', 'staging'].includes(process.env.NODE_ENV)) {
        throw new Error('Seed scripts with mock data or test attendance are strictly prohibited in production or staging environments.');
    }
    const opts = parseArgs();
    console.log('='.repeat(70));
    console.log('   CÔNG CỤ TẠO DỮ LIỆU CHẤM CÔNG KIỂM THỬ THEO HỢP ĐỒNG ĐÃ KÝ');
    console.log('='.repeat(70));
    console.log(`Thông số: Nhân viên=${opts.code}, Tháng=${opts.month}/${opts.year}, Chế độ=${opts.mode}, Xóa cũ=${opts.clear}\n`);

    const mongoUri = process.env.MONGODB_URI || 'mongodb://127.0.0.1:27017/employee_management';
    await mongoose.connect(mongoUri);

    // 1. Tìm nhân viên
    const employee = await Employee.findOne({ employee_code: opts.code });
    if (!employee) {
        console.error(`❌ Không tìm thấy nhân viên với mã: ${opts.code}`);
        await mongoose.disconnect();
        process.exit(1);
    }
    console.log(`✅ Tìm thấy nhân sự: [${employee.employee_code}] ${employee.full_name} (${employee.department} - ${employee.position})`);

    // 2. Tìm hợp đồng đã ký (Signed) có hiệu lực
    const { monthRange } = require('../utils/date');
    const { start, end } = monthRange(opts.year, opts.month);

    const signedContract = await Contract.findOne({
        employee_id: employee._id,
        status: 'Signed',
        start_date: { $lte: end },
        $or: [{ end_date: null }, { end_date: { $gte: start } }],
    }).sort({ start_date: -1 });

    if (!signedContract) {
        console.error(`❌ Không tìm thấy Hợp đồng đã ký ('Signed') có hiệu lực cho kỳ ${opts.month}/${opts.year}!`);
        await mongoose.disconnect();
        process.exit(1);
    }

    const totalAllowances = (signedContract.allowances || []).reduce((sum, a) => sum + (a.amount || 0), 0);
    console.log(`\n📄 HỢP ĐỒNG ĐÃ KÝ KẾT CÓ HIỆU LỰC:`);
    console.log(`   - Mã HĐ: ${signedContract._id}`);
    console.log(`   - Loại HĐ: ${signedContract.type} | Trạng thái: ${signedContract.status}`);
    console.log(`   - Lương cơ bản: ${Number(signedContract.base_salary).toLocaleString('vi-VN')} đ`);
    console.log(`   - Danh mục phụ cấp ký kết (${signedContract.allowances.length} khoản):`);
    signedContract.allowances.forEach((a) => {
        console.log(`     + ${a.name}: ${Number(a.amount).toLocaleString('vi-VN')} đ`);
    });
    console.log(`     => Tổng phụ cấp: ${Number(totalAllowances).toLocaleString('vi-VN')} đ`);
    console.log(`   - Tổng thu nhập chuẩn theo hợp đồng (100% công): ${Number(signedContract.base_salary + totalAllowances).toLocaleString('vi-VN')} đ\n`);

    // 3. Tìm ca làm việc hành chính chuẩn (08:00 - 17:00)
    let officeShift = await Shift.findOne({ start_time: '08:00', end_time: '17:00' });
    if (!officeShift) {
        officeShift = await Shift.findOne({});
    }

    // 4. Xóa dữ liệu cũ nếu clear = true
    if (opts.clear) {
        const delAtt = await Attendance.deleteMany({
            employee_id: employee._id,
            work_date: { $gte: start, $lte: end },
        });
        const delShift = await ShiftAssignment.deleteMany({
            employee_id: employee._id,
            work_date: { $gte: start, $lte: end },
        });
        const delOt = await Overtime.deleteMany({
            employee_id: employee._id,
            work_date: { $gte: start, $lte: end },
        });
        const delPayroll = await Payroll.deleteMany({
            employee_id: employee._id,
            month: opts.month,
            year: opts.year,
            status: 'Draft',
        });
        console.log(`🧹 Đã dọn dẹp dữ liệu cũ tháng ${opts.month}/${opts.year}: ${delAtt.deletedCount} chấm công, ${delShift.deletedCount} phân ca, ${delOt.deletedCount} tăng ca, ${delPayroll.deletedCount} bảng lương nháp.`);
    }

    // 5. Xác định danh sách các ngày làm việc (Thứ Hai - Thứ Sáu) trong tháng
    const totalDays = getDaysInMonth(opts.year, opts.month);
    const weekdays = [];

    for (let day = 1; day <= totalDays; day++) {
        // Tạo ngày UTC theo chuẩn P1-PAY-01 (00:00:00 UTC)
        const date = new Date(Date.UTC(opts.year, opts.month - 1, day, 0, 0, 0, 0));
        const dayOfWeek = date.getUTCDay(); // 0 = Sun, 1 = Mon, ..., 6 = Sat
        if (dayOfWeek >= 1 && dayOfWeek <= 5) {
            weekdays.push({ day, date, dayOfWeek });
        }
    }

    console.log(`📅 Tháng ${opts.month}/${opts.year} có ${weekdays.length} ngày làm việc tiêu chuẩn (Thứ Hai - Thứ Sáu) = ${weekdays.length * 8} giờ tiêu chuẩn.`);

    // Chọn số ngày công dựa vào mode
    let targetDays = weekdays;
    let addOtRecord = false;

    if (opts.mode === 'partial') {
        // Chỉ đi làm 15 ngày để kiểm thử tính lương tỷ lệ theo hợp đồng
        targetDays = weekdays.slice(0, 15);
    } else if (opts.mode === 'with-ot' || opts.mode === 'full') {
        // Đủ 22 ngày làm việc + 1 bản ghi làm thêm 2h ngày thứ Sáu tuần thứ 3
        addOtRecord = true;
    }

    // 6. Tạo phân ca và chấm công
    const shiftDocs = [];
    const attDocs = [];
    const otDayIndex = (addOtRecord && targetDays.length >= 10) ? 9 : -1;

    targetDays.forEach(({ day, date }, idx) => {
        // Phân ca
        shiftDocs.push({
            employee_id: employee._id,
            shift_id: officeShift._id,
            work_date: date,
        });

        const isOtDay = idx === otDayIndex;
        // Chấm công: bình thường 08:00 - 17:00 giờ VN (01:00 - 10:00 UTC, 8h làm việc)
        // Ngày có OT 2h: 08:00 - 19:00 giờ VN (01:00 - 12:00 UTC, 10h làm việc bao gồm 2h OT)
        const checkIn = new Date(Date.UTC(opts.year, opts.month - 1, day, 1, 0, 0, 0));
        const checkOut = isOtDay
            ? new Date(Date.UTC(opts.year, opts.month - 1, day, 12, 0, 0, 0))
            : new Date(Date.UTC(opts.year, opts.month - 1, day, 10, 0, 0, 0));

        attDocs.push({
            employee_id: employee._id,
            shift_id: officeShift._id,
            work_date: date,
            check_in: checkIn,
            check_out: checkOut,
            worked_hours: isOtDay ? 10 : 8,
            ot_hours: isOtDay ? 2 : 0,
            late_minutes: 0,
            status: 'CheckedOut',
            review_status: 'verified',
            method: 'face',
        });
    });

    await ShiftAssignment.insertMany(shiftDocs);
    await Attendance.insertMany(attDocs);
    console.log(`✨ Đã tạo thành công:`);
    console.log(`   + ${shiftDocs.length} bản ghi phân ca (ShiftAssignment)`);
    console.log(`   + ${attDocs.length} bản ghi chấm công (Attendance, trạng thái CheckedOut)`);

    // 7. Tạo bản ghi Overtime nếu có
    if (otDayIndex >= 0) {
        const otTarget = targetDays[otDayIndex];
        await Overtime.create({
            employee_id: employee._id,
            work_date: otTarget.date,
            hours: 2,
            type: 'Weekday',
            status: REQUEST_STATUS.APPROVED,
            reason: 'Hoàn thành báo cáo tài chính quý theo yêu cầu HĐQT',
        });
        console.log(`   + 1 bản ghi làm thêm giờ (Overtime): 2.0h ngày ${otTarget.day}/${opts.month}/${opts.year} (Loại: Weekday, Trạng thái: Approved)`);
    }

    // 8. Chạy thử nghiệm ngay tính lương để đối chiếu kết quả theo hợp đồng đã ký
    console.log('\n' + '='.repeat(70));
    console.log('   KẾT QUẢ TÍNH LƯƠNG TỰ ĐỘNG DỰA TRÊN HỢP ĐỒNG ĐÃ KÝ');
    console.log('='.repeat(70));

    const payroll = await payrollService.generatePayroll({
        employee_id: employee._id,
        month: opts.month,
        year: opts.year,
        standard_month_hours: 176,
    }, employee._id);

    const calc = payroll.calculation_details;
    console.log(`\n👤 Nhân viên: ${employee.full_name} (${employee.employee_code})`);
    console.log(`🗓️ Kỳ lương: Tháng ${payroll.month}/${payroll.year}`);
    console.log(`⏱️ Tổng giờ làm việc thực tế: ${payroll.total_work_hours} giờ / 176 giờ chuẩn`);
    console.log(`⏱️ Giờ làm thêm (OT) được duyệt: ${payroll.total_overtime_hours} giờ`);
    console.log(`📊 Tỷ lệ hưởng lương hợp đồng (Attendance Ratio): ${(calc.attendance_ratio * 100).toFixed(2)}%`);
    console.log('-'.repeat(70));
    console.log(`💵 Lương cơ bản thực nhận:      ${Number(payroll.basic_salary).toLocaleString('vi-VN')} đ (HĐ: ${Number(calc.contract_basic_salary).toLocaleString('vi-VN')} đ)`);
    console.log(`💵 Phụ cấp thực nhận:            ${Number(payroll.allowance).toLocaleString('vi-VN')} đ (HĐ: ${Number(calc.contract_allowance).toLocaleString('vi-VN')} đ)`);
    console.log(`💵 Lương làm thêm giờ (OT 1.5x): ${Number(payroll.overtime_salary).toLocaleString('vi-VN')} đ`);
    console.log(`💵 Khấu trừ:                     ${Number(payroll.deduction).toLocaleString('vi-VN')} đ`);
    console.log(`🏆 LƯƠNG THỰC LĨNH (NET):        ${Number(payroll.net_salary).toLocaleString('vi-VN')} đ`);
    console.log('-'.repeat(70));

    console.log('\n📋 CHI TIẾT BẢNG PHÂN BỔ PHỤ CẤP THEO HỢP ĐỒNG ĐÃ KÝ:');
    (calc.contract_allowances_breakdown || []).forEach((item) => {
        console.log(`   - ${item.name}: Định mức HĐ ${Number(item.contract_amount).toLocaleString('vi-VN')} đ -> Hưởng thực tế: ${Number(item.payable_amount).toLocaleString('vi-VN')} đ`);
    });

    console.log(`\n📌 Snapshot hợp đồng đính kèm: ID=${calc.contract_id}, Trạng thái=${calc.contract_status}, Loại=${calc.contract_type}`);
    console.log(`✅ Hoàn tất! Bảng lương tháng ${opts.month}/${opts.year} cho ${opts.code} đã sẵn sàng trên trang Quản lý Bảng lương (Payroll).`);

    await mongoose.disconnect();
}

seedAttendance().catch((err) => {
    console.error('❌ Thất bại:', err);
    process.exit(1);
});
