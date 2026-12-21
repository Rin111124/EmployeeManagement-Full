'use strict';

const Overtime = require('../models/overtime');
const AppError = require('../utils/AppError');
const { requireOvertimeType, overtimeKey } = require('../utils/overtime');

// Single submissions and bulk requests must hold the same employee locks.
// The schema has a duration but no interval. Keep distinct reasons/hours on
// the same day, and only reject the same active request.
async function checkOvertime(row, employees = [row.employee_id]) {
    if (['Rejected', 'Cancelled'].includes(row.status)) return;
    requireOvertimeType(row.type);
    const day = new Date(row.work_date);
    day.setUTCHours(0, 0, 0, 0);
    if (!Number.isFinite(+day) || !(Number(row.hours) > 0 && Number.isFinite(Number(row.hours)))) {
        throw new AppError('Invalid overtime date or duration', 400);
    }
    if (new Set(employees.map(id => String(id).toLowerCase())).size !== employees.length) {
        throw new AppError('Danh sách tăng ca có mã nhân viên bị lặp.', 409);
    }
    const matches = await Overtime.find({
        ...(row._id && { _id: { $ne: row._id } }),
        employee_id: { $in: employees },
        status: { $in: ['Pending', 'Approved'] },
        work_date: { $gte: day, $lt: new Date(+day + 86400000) },
        hours: Number(row.hours),
    }).select('type hours reason').lean();
    const key = overtimeKey(row);
    if (matches.some(entry => overtimeKey(entry) === key)) {
        throw new AppError('Đã có đơn tăng ca trùng ngày, số giờ, loại và lý do.', 409,
            { code: 'DUPLICATE_OVERTIME' });
    }
}

module.exports = checkOvertime;
