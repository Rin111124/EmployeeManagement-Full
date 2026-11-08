/**
 * Script đối soát dữ liệu chấm công giữa Attendance Service và Backend DB.
 * 
 * Cách dùng:
 *   node scripts/reconcileAttendance.js --month=10 --year=2026
 * 
 * Kiểm tra:
 *   1. Records có ở Attendance Service nhưng thiếu ở Backend DB (mất mát sync)
 *   2. Records đã check-out ở Attendance Service nhưng Backend vẫn MissingCheckout hoặc CheckedIn
 *   3. Số lượng records khớp hoàn toàn
 */

'use strict';

require('dotenv').config();
const fs = require('fs');
const path = require('path');
const mongoose = require('mongoose');

const backendUri = process.env.MONGODB_URI || 'mongodb://localhost:27017/employee_management';
const attendanceServiceUri = process.env.ATTENDANCE_MONGODB_URI || 'mongodb://localhost:27017/attendance_service';

const VN_OFFSET_MS = 7 * 60 * 60 * 1000;
function workDateFromTimestamp(val) {
    const d = new Date(new Date(val).getTime() + VN_OFFSET_MS);
    return new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate(), 0, 0, 0, 0));
}

function formatDateKey(d) {
    const date = new Date(d);
    return `${date.getUTCFullYear()}-${String(date.getUTCMonth() + 1).padStart(2, '0')}-${String(date.getUTCDate()).padStart(2, '0')}`;
}

async function run() {
    const args = process.argv.slice(2);
    let month = new Date().getUTCMonth() + 1;
    let year = new Date().getUTCFullYear();

    args.forEach(arg => {
        if (arg.startsWith('--month=')) month = parseInt(arg.split('=')[1], 10);
        if (arg.startsWith('--year=')) year = parseInt(arg.split('=')[1], 10);
    });

    console.log(`[RECONCILE] Bắt đầu đối soát kỳ: Tháng ${month}/${year}`);

    const startDate = new Date(Date.UTC(year, month - 1, 1, 0, 0, 0, 0));
    const endDate = new Date(Date.UTC(year, month, 0, 23, 59, 59, 999));

    console.log(`[RECONCILE] Connecting to Backend DB: ${backendUri}`);
    const backendConn = await mongoose.createConnection(backendUri).asPromise();
    const BackendAttendance = backendConn.collection('attendance');
    const BackendEmployee = backendConn.collection('employees');

    console.log(`[RECONCILE] Connecting to Attendance Service DB: ${attendanceServiceUri}`);
    let asConn = null;
    let AsAttendance = null;
    try {
        asConn = await mongoose.createConnection(attendanceServiceUri).asPromise();
        AsAttendance = asConn.collection('attendances');
    } catch (err) {
        console.warn(`[RECONCILE] Không thể kết nối trực tiếp DB Attendance Service (${err.message}). Bỏ qua so sánh direct DB.`);
    }

    if (!AsAttendance) {
        console.log('[RECONCILE] Kết thúc do không kết nối được Attendance Service DB.');
        await backendConn.close();
        return;
    }

    // 1. Lấy dữ liệu từ Attendance Service DB trong tháng
    const asRecords = await AsAttendance.find({
        check_in: { $gte: startDate, $lte: endDate },
    }).toArray();

    // 2. Lấy dữ liệu từ Backend DB trong tháng
    const beRecords = await BackendAttendance.find({
        work_date: { $gte: startDate, $lte: endDate },
    }).toArray();

    console.log(`[RECONCILE] Số bản ghi Attendance Service: ${asRecords.length}`);
    console.log(`[RECONCILE] Số bản ghi Backend DB: ${beRecords.length}`);

    // Map backend theo key: `${employee_id_str}_${dateKey}`
    const beMap = new Map();
    beRecords.forEach(r => {
        const key = `${r.employee_id.toString()}_${formatDateKey(r.work_date)}`;
        beMap.set(key, r);
    });

    const missingInBackend = [];
    const statusMismatches = [];
    let fullyMatchedCount = 0;

    for (const asRec of asRecords) {
        const workDate = workDateFromTimestamp(asRec.check_in);
        const dateKey = formatDateKey(workDate);
        const empIdStr = asRec.employee_id ? asRec.employee_id.toString() : '';
        const key = `${empIdStr}_${dateKey}`;

        const beRec = beMap.get(key);
        if (!beRec) {
            missingInBackend.push({
                attendance_service_id: asRec._id,
                employee_id: empIdStr,
                check_in: asRec.check_in,
                check_out: asRec.check_out,
                status: asRec.status,
            });
        } else {
            // Có ở cả 2 bên -> kiểm tra tính nhất quán của check_out
            if (asRec.check_out && !beRec.check_out) {
                statusMismatches.push({
                    backend_id: beRec._id,
                    employee_id: empIdStr,
                    work_date: dateKey,
                    as_check_out: asRec.check_out,
                    be_status: beRec.status,
                    reason: 'Đã check-out trên Kiosk nhưng Backend vẫn thiếu check-out',
                });
            } else {
                fullyMatchedCount++;
            }
        }
    }

    const report = {
        month,
        year,
        generated_at: new Date().toISOString(),
        summary: {
            attendance_service_total: asRecords.length,
            backend_total: beRecords.length,
            fully_matched: fullyMatchedCount,
            missing_in_backend_count: missingInBackend.length,
            status_mismatch_count: statusMismatches.length,
        },
        missing_in_backend: missingInBackend,
        status_mismatches: statusMismatches,
    };

    const filename = `reconcile-report-${year}-${String(month).padStart(2, '0')}.json`;
    const outputPath = path.join(__dirname, filename);
    fs.writeFileSync(outputPath, JSON.stringify(report, null, 2), 'utf-8');

    console.log(`[RECONCILE] Báo cáo đối soát hoàn thành: ${outputPath}`);
    console.log(`[RECONCILE] Kết quả: Khớp = ${fullyMatchedCount}, Thiếu ở Backend = ${missingInBackend.length}, Sai lệch trạng thái = ${statusMismatches.length}`);

    await backendConn.close();
    if (asConn) await asConn.close();
}

run().catch(err => {
    console.error('[RECONCILE] Lỗi thực thi đối soát:', err);
    process.exit(1);
});

