const { AttendanceDispute, Attendance, Employee } = require('../models');
const attendanceService = require('./attendance.service');
const AppError = require('../utils/AppError');
const guard = require('./periodGuard');
const scope = require('./employeeScope');
const { startOfDay, endOfDay } = require('../utils/date');
const timeFields = 'work_date check_in check_out worked_hours status review_status updatedAt';

async function createDispute(employeeId, payload) {
    if (!employeeId) {
        throw new AppError('Employee profile required', 400);
    }

    const workDate = startOfDay(payload.work_date);
    if (isNaN(workDate.getTime())) {
        throw new AppError('Invalid work date', 400);
    }

    // Check for existing pending dispute on this date
    const dayFilter = { $gte: workDate, $lte: endOfDay(workDate) };

    const existingPending = await AttendanceDispute.findOne({
        employee_id: employeeId,
        work_date: dayFilter,
        status: 'Pending',
    });

    if (existingPending) {
        throw new AppError('A pending attendance dispute already exists for this date', 409);
    }

    // Find linked attendance if not provided
    let attendanceId = payload.attendance_id || null;
    if (attendanceId && !await Attendance.exists({ _id: attendanceId, employee_id: employeeId, work_date: workDate })) {
        throw new AppError('Attendance must match employee and work date', 400);
    }
    if (!attendanceId) {
        const foundAttendance = await Attendance.findOne({
            employee_id: employeeId,
            work_date: dayFilter,
        });
        if (foundAttendance) {
            attendanceId = foundAttendance._id;
        }
    }

    const dispute = await AttendanceDispute.create({
        employee_id: employeeId,
        attendance_id: attendanceId,
        work_date: workDate,
        dispute_type: payload.dispute_type || 'wrong_time',
        proposed_check_in: payload.proposed_check_in ? new Date(payload.proposed_check_in) : null,
        proposed_check_out: payload.proposed_check_out ? new Date(payload.proposed_check_out) : null,
        reason: payload.reason,
        evidence: payload.evidence || '',
        status: 'Pending',
    });

    return AttendanceDispute.findById(dispute._id)
        .populate('employee_id', 'full_name employee_code department position')
        .populate('attendance_id', timeFields);
}

async function listDisputes(query = {}, requestingUser) {
    const page = Number(query.page || 1);
    const limit = Number(query.limit || 20);
    const filter = {};

    const employee = await scope.filterFor(requestingUser, query.employee_id);
    if (employee) filter.employee_id = employee;

    if (query.search) {
        const matcher = new RegExp(query.search.trim().replace(/[.*+?^$(){}|[\]\\]/g, '\\$&'), 'i');
        filter.employee_id = { $in: await Employee.distinct('_id', {
            ...(employee && { _id: employee }), $or: [{ full_name: matcher }, { employee_code: matcher }],
        }) };
    }

    if (query.status) {
        filter.status = query.status;
    }

    if (query.from || query.to) {
        filter.work_date = {};
        if (query.from) filter.work_date.$gte = startOfDay(query.from);
        if (query.to) filter.work_date.$lte = endOfDay(query.to);
    }

    const [items, total] = await Promise.all([
        AttendanceDispute.find(filter)
            .sort({ createdAt: -1 })
            .skip((page - 1) * limit)
            .limit(limit)
            .populate('employee_id', 'full_name employee_code department position')
            .populate('attendance_id', timeFields)
            .populate('reviewed_by', 'username roles').lean(),
        AttendanceDispute.countDocuments(filter),
    ]);

    // A scan may arrive after a dispute without an attendance link was filed.
    const missing = items.filter(item => item.status === 'Pending' && !item.attendance_id && item.employee_id);
    if (missing.length) {
        const rows = await Attendance.find({ $or: missing.map(item => ({
            employee_id: item.employee_id._id, work_date: item.work_date,
        })) }).select(timeFields + ' employee_id').lean();
        for (const item of missing) {
            item.attendance_id = rows.find(row => String(row.employee_id) === String(item.employee_id._id)
                && +row.work_date === +item.work_date) || null;
        }
    }

    return {
        items,
        pagination: {
            page,
            limit,
            total,
            total_pages: Math.ceil(total / limit),
        },
    };
}

async function getDispute(id, requestingUser) {
    const dispute = await AttendanceDispute.findById(id)
        .populate('employee_id', 'full_name employee_code department position')
        .populate('attendance_id', timeFields)
        .populate('reviewed_by', 'username roles');

    if (!dispute) {
        throw new AppError('Attendance dispute not found', 404);
    }

    await scope.check(requestingUser, dispute.employee_id);
    return dispute;
}

async function cancelDispute(id, employeeId) {
    const dispute = await AttendanceDispute.findById(id);
    if (!dispute) {
        throw new AppError('Attendance dispute not found', 404);
    }

    if (!employeeId || dispute.employee_id.toString() !== employeeId.toString()) {
        throw new AppError('You do not have permission to cancel this dispute', 403);
    }

    if (dispute.status !== 'Pending') {
        throw new AppError('Only pending disputes can be cancelled', 409);
    }

    dispute.status = 'Cancelled';
    dispute.reviewed_at = new Date();
    dispute.review_note = 'Cancelled by employee';
    await dispute.save();

    return dispute;
}

async function approveDispute(id, reviewerId, reviewNote, user, expected) {
    const dispute = await AttendanceDispute.findById(id);
    if (!dispute) {
        throw new AppError('Attendance dispute not found', 404);
    }

    if (dispute.status !== 'Pending') {
        throw new AppError(`Dispute is already ${dispute.status.toLowerCase()}`, 409);
    }

    await scope.reviewer(user, reviewerId, dispute.employee_id);
    const date = new Date(dispute.work_date);
    date.setUTCHours(0, 0, 0, 0);
    await guard.assertOpen(dispute.employee_id, date);
    const previous = await Attendance.findOne({ employee_id: dispute.employee_id, work_date: date }).lean();
    if (expected !== undefined && (expected === null ? Boolean(previous) :
        String(previous?._id) !== expected.id || +previous.updatedAt !== +expected.updated_at)) {
        throw new AppError('Attendance changed since review. Reload and compare the new times.', 409,
            { code: 'DISPUTE_STALE' });
    }
    if (dispute.attendance_id && String(dispute.attendance_id) !== String(previous?._id)) {
        throw new AppError('Linked attendance no longer matches the employee or date', 409);
    }
    const check_in = dispute.proposed_check_in || previous?.check_in;
    const check_out = dispute.proposed_check_out || previous?.check_out;
    if (!check_in || !check_out || (!dispute.proposed_check_in && !dispute.proposed_check_out)) {
        throw new AppError('Supply a correction with a complete pair of attendance times', 409);
    }
    if (+check_out <= +check_in || +check_in < +date - 7 * 3600000 || +check_in >= +date + 17 * 3600000) {
        throw new AppError('Check the business date and order of attendance times', 409);
    }

    // Transactions on replica sets. Standalone MongoDB uses the same employee
    // lock and compensates a failed decision without overwriting a newer edit.
    const connection = Attendance.db;
    const apply = async session => {
        let changed;
        try {
            changed = previous
                ? await attendanceService.updateAttendance(previous._id, { check_in, check_out,
                    review_status: 'approved', review_reason: 'Dispute ' + id + ' approved' }, { session })
                : await attendanceService.createAttendance({ employee_id: dispute.employee_id, work_date: date,
                    check_in, check_out, method: 'manual' }, { session, approvedDisputeId: id });
            const decision = await AttendanceDispute.updateOne({ _id: id, status: 'Pending' }, { $set: {
                status: 'Approved', attendance_id: changed._id, reviewed_by: reviewerId,
                original_times: { check_in: previous?.check_in || null, check_out: previous?.check_out || null },
                reviewed_at: new Date(), review_note: reviewNote || 'Approved by manager',
            } }, { session });
            if (!decision.modifiedCount) throw new AppError('Dispute has already been processed', 409);
        } catch (error) {
            if (!session && changed && !await AttendanceDispute.exists({ _id: id, status: 'Approved', attendance_id: changed._id })) {
                const revision = { _id: changed._id, updatedAt: changed.updatedAt };
                if (previous) await Attendance.collection.replaceOne(revision, previous);
                else await Attendance.collection.deleteOne(revision);
            }
            throw error;
        }
    };
    const hello = await connection.db.admin().command({ hello: 1 });
    if (hello.setName || hello.msg === 'isdbgrid') await connection.transaction(apply);
    else await apply(null);

    return AttendanceDispute.findById(dispute._id)
        .populate('employee_id', 'full_name employee_code department position')
        .populate('attendance_id', timeFields)
        .populate('reviewed_by', 'username roles');
}

async function rejectDispute(id, reviewerId, reviewNote, user) {
    const dispute = await AttendanceDispute.findById(id);
    if (!dispute) {
        throw new AppError('Attendance dispute not found', 404);
    }

    if (dispute.status !== 'Pending') {
        throw new AppError(`Dispute is already ${dispute.status.toLowerCase()}`, 409);
    }

    await scope.reviewer(user, reviewerId, dispute.employee_id);
    dispute.status = 'Rejected';
    dispute.reviewed_by = reviewerId;
    dispute.reviewed_at = new Date();
    dispute.review_note = reviewNote || 'Rejected by manager';
    await dispute.save();

    return AttendanceDispute.findById(dispute._id)
        .populate('employee_id', 'full_name employee_code department position')
        .populate('attendance_id', timeFields)
        .populate('reviewed_by', 'username roles');
}

function serialized(operation) {
    return async (id, ...args) => {
        const row = await AttendanceDispute.findById(id).select('employee_id');
        if (!row) throw new AppError('Attendance dispute not found', 404);
        return guard.withLocks([row.employee_id], () => operation(id, ...args));
    };
}

module.exports = {
    createDispute: (id, data) => guard.withLocks([id], () => createDispute(id, data)),
    listDisputes, getDispute,
    cancelDispute: serialized(cancelDispute),
    approveDispute: serialized(approveDispute),
    rejectDispute: serialized(rejectDispute),
};
