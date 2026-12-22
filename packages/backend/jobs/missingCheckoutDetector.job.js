'use strict';
const Attendance = require('../models/attendance');
const { ShiftAssignment } = require('../models');
const { checkoutDeadline } = require('../services/attendance.service');
const guard = require('../services/periodGuard');

// An overnight shift is still open at midnight. Recheck the revision under
// the employee lock so a concurrent checkout always wins over the detector.
async function detectMissingCheckouts(employee, now = new Date()) {
    const candidates = await Attendance.find({
        ...(employee && { employee_id: employee }),
        status: 'CheckedIn', check_out: null, check_in: { $ne: null, $lt: now },
    }).populate('shift_id').lean();
    const updatedIds = [];
    for (const row of candidates) {
        const shift = row.shift_id || (await ShiftAssignment.findOne({
            employee_id: row.employee_id, work_date: row.work_date,
        }).populate('shift_id').lean())?.shift_id;
        if (now <= checkoutDeadline(row, shift)) continue;
        await guard.writePeriod(row.employee_id, row.work_date, undefined, async () => {
            const changed = await Attendance.updateOne({
                _id: row._id, status: 'CheckedIn', check_out: null, updatedAt: row.updatedAt,
            }, { $set: { status: 'MissingCheckout', worked_hours: 0, calculated_ot_hours: 0,
                review_status: 'pending_review', review_reason: 'SHIFT_MISSING_CHECKOUT' } });
            if (changed.modifiedCount) updatedIds.push(row._id);
        });
    }
    return { detected: updatedIds.length, updatedIds };
}

module.exports = { detectMissingCheckouts };
