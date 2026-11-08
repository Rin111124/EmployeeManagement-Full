const { AttendanceDispute, Attendance } = require('../models');
const attendanceService = require('./attendance.service');
const AppError = require('../utils/AppError');
const { MANAGEMENT_ROLES } = require('../constants/roles');

async function createDispute(employeeId, payload) {
    if (!employeeId) {
        throw new AppError('Employee profile required', 400);
    }

    const workDate = new Date(payload.work_date);
    if (isNaN(workDate.getTime())) {
        throw new AppError('Invalid work date', 400);
    }

    // Check for existing pending dispute on this date
    const startOfDay = new Date(workDate);
    startOfDay.setUTCHours(0, 0, 0, 0);
    const endOfDay = new Date(workDate);
    endOfDay.setUTCHours(23, 59, 59, 999);

    const existingPending = await AttendanceDispute.findOne({
        employee_id: employeeId,
        work_date: { $gte: startOfDay, $lte: endOfDay },
        status: 'Pending',
    });

    if (existingPending) {
        throw new AppError('A pending attendance dispute already exists for this date', 409);
    }

    // Find linked attendance if not provided
    let attendanceId = payload.attendance_id || null;
    if (!attendanceId) {
        const foundAttendance = await Attendance.findOne({
            employee_id: employeeId,
            work_date: { $gte: startOfDay, $lte: endOfDay },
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
        .populate('attendance_id');
}

async function listDisputes(query = {}, requestingUser) {
    const page = Number(query.page || 1);
    const limit = Number(query.limit || 20);
    const filter = {};

    const userRoles = requestingUser?.roles || [];
    const isManagement = MANAGEMENT_ROLES.some((role) => userRoles.includes(role));

    if (!isManagement) {
        const empId = requestingUser.employee_id?._id || requestingUser.employee_id;
        if (!empId) {
            return { items: [], pagination: { page: 1, limit, total: 0, total_pages: 0 } };
        }
        filter.employee_id = empId;
    } else if (query.employee_id) {
        filter.employee_id = query.employee_id;
    }

    if (query.status) {
        filter.status = query.status;
    }

    if (query.from || query.to) {
        filter.work_date = {};
        if (query.from) filter.work_date.$gte = new Date(query.from);
        if (query.to) filter.work_date.$lte = new Date(query.to);
    }

    const [items, total] = await Promise.all([
        AttendanceDispute.find(filter)
            .sort({ createdAt: -1 })
            .skip((page - 1) * limit)
            .limit(limit)
            .populate('employee_id', 'full_name employee_code department position')
            .populate('attendance_id')
            .populate('reviewed_by', 'username roles'),
        AttendanceDispute.countDocuments(filter),
    ]);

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
        .populate('attendance_id')
        .populate('reviewed_by', 'username roles');

    if (!dispute) {
        throw new AppError('Attendance dispute not found', 404);
    }

    const userRoles = requestingUser?.roles || [];
    const isManagement = MANAGEMENT_ROLES.some((role) => userRoles.includes(role));
    const empId = requestingUser.employee_id?._id || requestingUser.employee_id;

    if (!isManagement && (!empId || dispute.employee_id._id.toString() !== empId.toString())) {
        throw new AppError('You do not have permission to access this dispute', 403);
    }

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

async function approveDispute(id, reviewerId, reviewNote) {
    const dispute = await AttendanceDispute.findById(id);
    if (!dispute) {
        throw new AppError('Attendance dispute not found', 404);
    }

    if (dispute.status !== 'Pending') {
        throw new AppError(`Dispute is already ${dispute.status.toLowerCase()}`, 409);
    }

    // Apply change to Attendance record
    let attendanceDoc = null;
    if (dispute.attendance_id) {
        attendanceDoc = await Attendance.findById(dispute.attendance_id);
    } else {
        const startOfDay = new Date(dispute.work_date);
        startOfDay.setUTCHours(0, 0, 0, 0);
        const endOfDay = new Date(dispute.work_date);
        endOfDay.setUTCHours(23, 59, 59, 999);

        attendanceDoc = await Attendance.findOne({
            employee_id: dispute.employee_id,
            work_date: { $gte: startOfDay, $lte: endOfDay },
        });
    }

    if (attendanceDoc) {
        const updatePayload = {};
        if (dispute.proposed_check_in) updatePayload.check_in = dispute.proposed_check_in;
        if (dispute.proposed_check_out) updatePayload.check_out = dispute.proposed_check_out;
        if (updatePayload.check_in || updatePayload.check_out) {
            await attendanceService.updateAttendance(attendanceDoc._id, updatePayload);
        }
    } else if (dispute.proposed_check_in) {
        // Create new attendance record if none existed
        const createPayload = {
            employee_id: dispute.employee_id,
            work_date: dispute.work_date,
            check_in: dispute.proposed_check_in,
            check_out: dispute.proposed_check_out || null,
            method: 'manual',
        };
        const created = await attendanceService.createAttendance(createPayload);
        dispute.attendance_id = created._id;
    }

    dispute.status = 'Approved';
    dispute.reviewed_by = reviewerId;
    dispute.reviewed_at = new Date();
    dispute.review_note = reviewNote || 'Approved by manager';
    await dispute.save();

    return AttendanceDispute.findById(dispute._id)
        .populate('employee_id', 'full_name employee_code department position')
        .populate('attendance_id')
        .populate('reviewed_by', 'username roles');
}

async function rejectDispute(id, reviewerId, reviewNote) {
    const dispute = await AttendanceDispute.findById(id);
    if (!dispute) {
        throw new AppError('Attendance dispute not found', 404);
    }

    if (dispute.status !== 'Pending') {
        throw new AppError(`Dispute is already ${dispute.status.toLowerCase()}`, 409);
    }

    dispute.status = 'Rejected';
    dispute.reviewed_by = reviewerId;
    dispute.reviewed_at = new Date();
    dispute.review_note = reviewNote || 'Rejected by manager';
    await dispute.save();

    return AttendanceDispute.findById(dispute._id)
        .populate('employee_id', 'full_name employee_code department position')
        .populate('attendance_id')
        .populate('reviewed_by', 'username roles');
}

module.exports = {
    createDispute,
    listDisputes,
    getDispute,
    cancelDispute,
    approveDispute,
    rejectDispute,
};
