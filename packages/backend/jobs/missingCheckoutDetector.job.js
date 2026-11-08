'use strict';

/**
 * Missing Checkout Auto-Detection Job
 *
 * Phát hiện các bản ghi chấm công còn ở trạng thái 'CheckedIn' vào cuối ngày
 * (sau khi hầu hết ca tan), chuyển sang 'MissingCheckout' và set worked_hours = 0.
 *
 * Timezone convention (P1-PAY-01):
 *   work_date được lưu dưới dạng UTC midnight tương ứng với ngày lịch ở UTC+7.
 *   Ví dụ: ngày 28/10 VN => 2026-10-27T17:00:00Z trong MongoDB.
 *   workDateFromTimestamp() dùng cùng logic với attendance.service.js.
 */

const Attendance = require('../models/attendance');
const logger = require('../utils/logger');

/** UTC+7 offset tính theo milliseconds — đồng nhất với attendance.service.js */
const VN_OFFSET_MS = 7 * 60 * 60 * 1000;

/**
 * Trả về work_date (UTC midnight) của ngày hiện tại tính theo VN timezone (UTC+7).
 * Kết quả nhất quán với hàm workDateFromTimestamp() trong attendance.service.js.
 *
 * @returns {Date} UTC Date object đại diện cho 00:00:00 UTC của ngày VN hôm nay
 */
function getTodayWorkDate() {
    const shifted = new Date(Date.now() + VN_OFFSET_MS);
    return new Date(Date.UTC(shifted.getUTCFullYear(), shifted.getUTCMonth(), shifted.getUTCDate()));
}

/**
 * Phát hiện và cập nhật các bản ghi attendance bị thiếu check-out trong ngày hôm nay.
 *
 * Điều kiện lọc:
 *   - status === 'CheckedIn'  (đã check-in nhưng chưa check-out)
 *   - work_date === today (tính theo VN UTC+7)
 *
 * Mỗi bản ghi tìm thấy sẽ được cập nhật:
 *   - status  → 'MissingCheckout'
 *   - worked_hours → 0
 *
 * @returns {Promise<{ detected: number, updatedIds: import('mongoose').Types.ObjectId[] }>}
 */
async function detectMissingCheckouts() {
    const todayWorkDate = getTodayWorkDate();

    logger.info('[MissingCheckoutDetector] Starting detection', {
        todayWorkDate: todayWorkDate.toISOString(),
    });

    // Tìm tất cả bản ghi CheckedIn chưa check-out trong ngày hôm nay
    const stuckRecords = await Attendance.find({
        status: 'CheckedIn',
        work_date: todayWorkDate,
    }).select('_id employee_id check_in').lean();

    if (stuckRecords.length === 0) {
        logger.info('[MissingCheckoutDetector] No missing checkouts detected today');
        return { detected: 0, updatedIds: [] };
    }

    const updatedIds = stuckRecords.map((r) => r._id);

    // Bulk update — dùng updateMany để tối ưu số lượng DB round-trips
    await Attendance.updateMany(
        { _id: { $in: updatedIds } },
        {
            $set: {
                status: 'MissingCheckout',
                worked_hours: 0,
            },
        },
    );

    logger.info('[MissingCheckoutDetector] Detection complete', {
        detected: updatedIds.length,
        todayWorkDate: todayWorkDate.toISOString(),
        updatedIds: updatedIds.map((id) => id.toString()),
    });

    return { detected: updatedIds.length, updatedIds };
}

module.exports = { detectMissingCheckouts };
