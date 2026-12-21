const attendanceDisputeService = require('../services/attendanceDispute.service');
const auditService = require('../services/audit.service');
const { AUDIT_ACTIONS } = require('../constants/auditActions');
const asyncHandler = require('../utils/asyncHandler');
const AppError = require('../utils/AppError');

const createDispute = asyncHandler(async (req, res) => {
    const employeeId = req.user.employee_id?._id || req.user.employee_id;
    if (!employeeId) {
        throw new AppError('No employee profile associated with this account', 400);
    }

    const dispute = await attendanceDisputeService.createDispute(employeeId, req.body);
    await auditService.logAction({
        userId: req.user._id,
        action: AUDIT_ACTIONS.ATTENDANCE_DISPUTE_SUBMIT,
        target: { type: 'AttendanceDispute', id: dispute._id },
        metadata: { work_date: req.body.work_date, dispute_type: req.body.dispute_type },
        req,
    });

    res.status(201).json({
        success: true,
        message: 'Attendance dispute submitted successfully',
        data: dispute,
    });
});

const listDisputes = asyncHandler(async (req, res) => {
    const result = await attendanceDisputeService.listDisputes(req.query, req.user);
    res.json({
        success: true,
        data: result.items,
        pagination: result.pagination,
    });
});

const getDispute = asyncHandler(async (req, res) => {
    const dispute = await attendanceDisputeService.getDispute(req.params.id, req.user);
    res.json({
        success: true,
        data: dispute,
    });
});

const cancelDispute = asyncHandler(async (req, res) => {
    const employeeId = req.user.employee_id?._id || req.user.employee_id;
    const dispute = await attendanceDisputeService.cancelDispute(req.params.id, employeeId);

    await auditService.logAction({
        userId: req.user._id,
        action: AUDIT_ACTIONS.ATTENDANCE_DISPUTE_CANCEL,
        target: { type: 'AttendanceDispute', id: dispute._id },
        req,
    });

    res.json({
        success: true,
        message: 'Attendance dispute cancelled successfully',
        data: dispute,
    });
});

const approveDispute = asyncHandler(async (req, res) => {
    const dispute = await attendanceDisputeService.approveDispute(
        req.params.id,
        req.user._id,
        req.body.review_note,
        req.user,
        req.body.expected_attendance
    );

    await auditService.logAction({
        userId: req.user._id,
        action: AUDIT_ACTIONS.ATTENDANCE_DISPUTE_APPROVE,
        target: { type: 'AttendanceDispute', id: dispute._id },
        metadata: { review_note: req.body.review_note },
        req,
    });

    res.json({
        success: true,
        message: 'Attendance dispute approved and attendance record updated',
        data: dispute,
    });
});

const rejectDispute = asyncHandler(async (req, res) => {
    const dispute = await attendanceDisputeService.rejectDispute(
        req.params.id,
        req.user._id,
        req.body.review_note,
        req.user
    );

    await auditService.logAction({
        userId: req.user._id,
        action: AUDIT_ACTIONS.ATTENDANCE_DISPUTE_REJECT,
        target: { type: 'AttendanceDispute', id: dispute._id },
        metadata: { review_note: req.body.review_note },
        req,
    });

    res.json({
        success: true,
        message: 'Attendance dispute rejected',
        data: dispute,
    });
});

module.exports = {
    createDispute,
    listDisputes,
    getDispute,
    cancelDispute,
    approveDispute,
    rejectDispute,
};

