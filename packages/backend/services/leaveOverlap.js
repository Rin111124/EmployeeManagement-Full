'use strict';

const LeaveRequest = require('../models/leaveRequest');
const AppError = require('../utils/AppError');

const day = value => {
    const date = new Date(value);
    date.setUTCHours(0, 0, 0, 0);
    return date;
};

// Caller must hold the employee write lock across this check AND the write.
// This also covers pending requests created before half-day support.
async function validateLeave(row) {
    const start = day(row.start_date);
    const end = day(row.end_date);
    const days = (+end - +start) / 86400000 + 1;
    if (!(days > 0 && row.total_days > 0 && row.total_days <= days && Number.isInteger(row.total_days * 2))) {
        throw new AppError('Invalid leave dates or duration', 400);
    }
    if (row.leave_period && (days !== 1 || row.total_days !== 0.5)) {
        throw new AppError('Choose a single date and 0.5 days for morning or afternoon leave', 400);
    }
    if (['Rejected', 'Cancelled'].includes(row.status)) return;
    const query = {
        employee_id: row.employee_id,
        status: { $in: ['Pending', 'Approved'] },
        start_date: { $lt: new Date(+end + 86400000) },
        end_date: { $gte: start },
    };
    if (row._id) query._id = { $ne: row._id };
    if (row.leave_period) {
        query.leave_period = { $ne: row.leave_period === 'morning' ? 'afternoon' : 'morning' };
    }
    if (await LeaveRequest.exists(query)) throw new AppError('Overlapping leave request for this date or half-day', 409);
}

module.exports = validateLeave;
