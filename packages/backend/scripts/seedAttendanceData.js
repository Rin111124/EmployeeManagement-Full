/**
 * seedAttendanceData.js
 *
 * Tiện ích thêm dữ liệu chấm công linh hoạt cho hệ thống:
 * 1. Chấm công hôm nay (Today Live Check-ins):
 *    node packages/backend/scripts/seedAttendanceData.js --today
 * 2. Chấm công theo tháng cho các nhân sự có hợp đồng:
 *    node packages/backend/scripts/seedAttendanceData.js --month=10 --year=2026
 * 3. Chấm công cho 1 nhân sự cụ thể:
 *    node packages/backend/scripts/seedAttendanceData.js --code=EMP001 --month=10 --year=2026
 */
const mongoose = require('mongoose');
const path = require('path');
require('dotenv').config({ path: path.join(__dirname, '../.env') });

const {
  Attendance,
  Employee,
  Shift,
  ShiftAssignment,
  Device,
  Contract,
} = require('../models');

function parseArgs() {
  const args = process.argv.slice(2);
  const options = {
    today: false,
    month: null,
    year: 2026,
    code: null,
    count: 30, // số nhân viên nếu chạy --today
  };

  args.forEach((arg) => {
    if (arg === '--today') options.today = true;
    else if (arg.startsWith('--month=')) options.month = parseInt(arg.split('=')[1], 10);
    else if (arg.startsWith('--year=')) options.year = parseInt(arg.split('=')[1], 10);
    else if (arg.startsWith('--code=')) options.code = arg.split('=')[1].trim();
    else if (arg.startsWith('--count=')) options.count = parseInt(arg.split('=')[1], 10);
  });

  // Nếu không truyền gì, mặc định là --today
  if (!options.today && !options.month) {
    options.today = true;
  }

  return options;
}

function getUtcMidnight(date) {
  return new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), date.getUTCDate(), 0, 0, 0, 0));
}

async function run() {
  const opts = parseArgs();
  const mongoUri = process.env.MONGODB_URI || 'mongodb://127.0.0.1:27017/employee_management';
  await mongoose.connect(mongoUri);

  console.log('='.repeat(70));
  console.log('   CÔNG CỤ TẠO DỮ LIỆU CHẤM CÔNG THỰC NGHIỆM (ATTENDANCE SEEDER)');
  console.log('='.repeat(70));

  // Lấy ca làm việc chuẩn 08:00 - 17:00
  let defaultShift = await Shift.findOne({ start_time: '08:00', end_time: '17:00' });
  if (!defaultShift) {
    defaultShift = await Shift.findOne({});
  }

  // Lấy thiết bị Kiosk (ưu tiên device approved)
  let kioskDevice = await Device.findOne({ status: 'approved', device_type: 'face' });
  if (!kioskDevice) {
    kioskDevice = await Device.findOne({});
  }

  console.log(`📌 Ca làm việc áp dụng: ${defaultShift?.shift_name || 'Standard'} (${defaultShift?.start_time} - ${defaultShift?.end_time})`);
  console.log(`📌 Thiết bị Kiosk ghi nhận: ${kioskDevice?.device_name || 'Kiosk Terminal'} (${kioskDevice?.location || 'Main Gate'})\n`);

  if (opts.today) {
    // ==========================================
    // CASE 1: TẠO DỮ LIỆU CHẤM CÔNG CHO HÔM NAY
    // ==========================================
    const now = new Date();
    const todayMidnight = getUtcMidnight(now);

    let employeesQuery = { status: { $ne: 'Resigned' } };
    if (opts.code) {
      employeesQuery.employee_code = opts.code;
    }

    const employees = await Employee.find(employeesQuery).limit(opts.count);
    console.log(`🎯 Tạo chấm công ngày hôm nay (${todayMidnight.toISOString().split('T')[0]}) cho ${employees.length} nhân viên...`);

    let createdCount = 0;
    let updatedCount = 0;

    for (let i = 0; i < employees.length; i++) {
      const emp = employees[i];

      // Đảm bảo có phân ca (ShiftAssignment) cho ngày hôm nay
      await ShiftAssignment.findOneAndUpdate(
        { employee_id: emp._id, work_date: todayMidnight },
        {
          employee_id: emp._id,
          shift_id: defaultShift._id,
          work_date: todayMidnight,
        },
        { upsert: true, new: true }
      );

      // Random giờ vào: đa số đúng giờ (07:45 - 07:59), một số ít đi muộn (08:05 - 08:30)
      const isLate = i % 8 === 0; // khoảng 12.5% đi muộn
      let checkInHour = 7;
      let checkInMin = 45 + Math.floor(Math.random() * 14); // 07:45 - 07:58 (giờ VN)
      let lateMinutes = 0;

      if (isLate) {
        checkInHour = 8;
        checkInMin = 5 + Math.floor(Math.random() * 25); // 08:05 - 08:30 (giờ VN)
        lateMinutes = checkInMin;
      }

      // Đổi giờ VN (UTC+7) sang UTC
      // 07:45 VN = 00:45 UTC; 08:15 VN = 01:15 UTC
      const utcCheckInHour = checkInHour - 7;
      const checkInTime = new Date(Date.UTC(
        todayMidnight.getUTCFullYear(),
        todayMidnight.getUTCMonth(),
        todayMidnight.getUTCDate(),
        utcCheckInHour,
        checkInMin,
        Math.floor(Math.random() * 59)
      ));

      // Quyết định trạng thái: Một nửa đã CheckOut (ví dụ ca sáng kết thúc hoặc chiều), một nửa đang CheckedIn
      const isCheckedOut = i % 3 === 0;
      let checkOutTime = null;
      let workedHours = 0;
      let status = 'CheckedIn';

      if (isCheckedOut) {
        // Check-out lúc 17:05 - 17:30 VN (10:05 - 10:30 UTC)
        checkOutTime = new Date(Date.UTC(
          todayMidnight.getUTCFullYear(),
          todayMidnight.getUTCMonth(),
          todayMidnight.getUTCDate(),
          10,
          5 + Math.floor(Math.random() * 25),
          0
        ));
        workedHours = 8;
        status = 'CheckedOut';
      }

      const attRecord = await Attendance.findOneAndUpdate(
        { employee_id: emp._id, work_date: todayMidnight },
        {
          employee_id: emp._id,
          shift_id: defaultShift._id,
          work_date: todayMidnight,
          check_in: checkInTime,
          check_out: checkOutTime,
          worked_hours: workedHours,
          late_minutes: lateMinutes,
          status: status,
          review_status: 'verified',
          method: 'face',
          device_id: kioskDevice ? kioskDevice._id : null,
          check_in_face_image: `/faces/kiosk_logs/emp_${emp.employee_code.toLowerCase()}_in.jpg`,
          check_out_face_image: isCheckedOut ? `/faces/kiosk_logs/emp_${emp.employee_code.toLowerCase()}_out.jpg` : null,
        },
        { upsert: true, new: true }
      );

      createdCount++;
      const timeStrVN = `${String(checkInHour).padStart(2, '0')}:${String(checkInMin).padStart(2, '0')}`;
      console.log(`   [${emp.employee_code}] ${emp.full_name.padEnd(25)} | Vào: ${timeStrVN} | ${isLate ? `Đi muộn ${lateMinutes}p` : 'Đúng giờ'} | ${status}`);
    }

    console.log(`\n✅ Hoàn tất! Đã tạo/cập nhật ${createdCount} bản ghi chấm công ngày hôm nay.`);
    console.log(`👉 Bạn có thể vào Web HRMS Cổng quản trị (/dashboard hoặc /attendance) để thấy dữ liệu cập nhật ngay!`);

  } else if (opts.month) {
    // ==========================================
    // CASE 2: TẠO DỮ LIỆU CẢ THÁNG (THEO KỲ LƯƠNG)
    // ==========================================
    const totalDays = new Date(Date.UTC(opts.year, opts.month, 0)).getUTCDate();
    const weekdays = [];
    for (let day = 1; day <= totalDays; day++) {
      const date = new Date(Date.UTC(opts.year, opts.month - 1, day, 0, 0, 0, 0));
      const dayOfWeek = date.getUTCDay(); // 1 = Mon ... 5 = Fri
      if (dayOfWeek >= 1 && dayOfWeek <= 5) {
        weekdays.push({ day, date });
      }
    }

    let employeesQuery = { status: { $ne: 'Resigned' } };
    if (opts.code) {
      employeesQuery.employee_code = opts.code;
    }
    const employees = await Employee.find(employeesQuery).limit(opts.code ? 1 : 25);

    console.log(`🎯 Tạo dữ liệu tháng ${opts.month}/${opts.year} (${weekdays.length} ngày làm việc tiêu chuẩn) cho ${employees.length} nhân viên...`);

    let totalCreated = 0;
    for (const emp of employees) {
      const shiftDocs = [];
      const attDocs = [];

      for (let w = 0; w < weekdays.length; w++) {
        const { day, date } = weekdays[w];

        // 95% đi làm đầy đủ, 5% nghỉ ngẫu nhiên
        const isAbsent = Math.random() < 0.05;
        if (isAbsent) continue;

        const isLate = Math.random() < 0.08;
        const checkInMin = isLate ? 5 + Math.floor(Math.random() * 20) : Math.floor(Math.random() * 10);
        const lateMins = isLate ? checkInMin : 0;
        const checkInHourUTC = isLate ? 1 : 0; // 08:xx VN = 01:xx UTC; 07:5x VN = 00:5x UTC

        const checkIn = new Date(Date.UTC(opts.year, opts.month - 1, day, checkInHourUTC, 45 + (isLate ? 0 : checkInMin), 0));
        const checkOut = new Date(Date.UTC(opts.year, opts.month - 1, day, 10, Math.floor(Math.random() * 15), 0));

        shiftDocs.push({
          employee_id: emp._id,
          shift_id: defaultShift._id,
          work_date: date,
        });

        attDocs.push({
          employee_id: emp._id,
          shift_id: defaultShift._id,
          work_date: date,
          check_in: checkIn,
          check_out: checkOut,
          worked_hours: 8,
          late_minutes: lateMins,
          status: 'CheckedOut',
          review_status: 'verified',
          method: 'face',
          device_id: kioskDevice ? kioskDevice._id : null,
        });
      }

      // Xóa bản ghi cũ trong tháng
      const startDate = new Date(Date.UTC(opts.year, opts.month - 1, 1, 0, 0, 0));
      const endDate = new Date(Date.UTC(opts.year, opts.month, 0, 23, 59, 59));
      await Attendance.deleteMany({ employee_id: emp._id, work_date: { $gte: startDate, $lte: endDate } });
      await ShiftAssignment.deleteMany({ employee_id: emp._id, work_date: { $gte: startDate, $lte: endDate } });

      await ShiftAssignment.insertMany(shiftDocs);
      await Attendance.insertMany(attDocs);
      totalCreated += attDocs.length;
      console.log(`   + [${emp.employee_code}] ${emp.full_name}: Tạo ${attDocs.length} ngày công.`);
    }

    console.log(`\n✅ Hoàn tất! Đã tạo tổng cộng ${totalCreated} lượt chấm công tháng ${opts.month}/${opts.year}.`);
  }

  await mongoose.disconnect();
}

run().catch((err) => {
  console.error('❌ Lỗi:', err);
  process.exit(1);
});

