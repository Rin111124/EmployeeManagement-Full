const attendanceService = require('../services/attendance.service');
const { detectMissingCheckouts } = require('../jobs/missingCheckoutDetector.job');
const auditService = require('../services/audit.service');
const { AUDIT_ACTIONS } = require('../constants/auditActions');
const scope = require('../services/employeeScope');

async function scopedQuery(req) {
    return { ...req.query, employee_id: await scope.filterFor(req.user, req.query.employee_id) };
}

async function checkTarget(req, decision) {
    const row = await Attendance.findById(req.params.id).select('employee_id');
    if (row) await scope.check(req.user, row.employee_id, decision);
}
const asyncHandler = require('../utils/asyncHandler');
const socketManager = require('../utils/socket');
const { Attendance } = require('../models');
const { startOfDay } = require('../utils/date');

const checkIn = asyncHandler(async (req, res) => {
    const attendance = await attendanceService.checkIn(req.body, req.user);
    await auditService.logAction({
        userId: req.user._id,
        action: AUDIT_ACTIONS.ATTENDANCE_CHECK_IN,
        target: { type: 'Attendance', id: attendance._id },
        metadata: { employee_id: attendance.employee_id?._id || attendance.employee_id },
        req,
    });
    res.status(201).json({
        success: true,
        message: 'Check-in successfully',
        data: attendance,
    });
});

const checkOut = asyncHandler(async (req, res) => {
    const attendance = await attendanceService.checkOut(req.body, req.user);
    await auditService.logAction({
        userId: req.user._id,
        action: AUDIT_ACTIONS.ATTENDANCE_CHECK_OUT,
        target: { type: 'Attendance', id: attendance._id },
        metadata: { employee_id: attendance.employee_id?._id || attendance.employee_id },
        req,
    });
    res.json({
        success: true,
        message: 'Check-out successfully',
        data: attendance,
    });
});

const getHistory = asyncHandler(async (req, res) => {
    const result = await attendanceService.getHistory(await scopedQuery(req));
    res.json({
        success: true,
        data: result,
    });
});

const getAttendance = asyncHandler(async (req, res) => {
    await checkTarget(req, false);
    const attendance = await attendanceService.getAttendance(req.params.id);
    res.json({
        success: true,
        data: attendance,
    });
});

const createAttendance = asyncHandler(async (req, res) => {
    await scope.check(req.user, req.body.employee_id, true);
    const attendance = await attendanceService.createAttendance(req.body);
    await auditService.logAction({
        userId: req.user._id,
        action: 'ATTENDANCE_CREATE_MANUAL',
        target: { type: 'Attendance', id: attendance._id },
        metadata: { employee_id: attendance.employee_id?._id || attendance.employee_id },
        req,
    });
    res.status(201).json({
        success: true,
        message: 'Attendance created manually',
        data: attendance,
    });
});

const updateAttendance = asyncHandler(async (req, res) => {
    await checkTarget(req, true);
    const requestedChanges = Object.fromEntries(
        Object.entries(req.body).filter(([field]) => !['reason', 'check_in_face_image', 'check_out_face_image'].includes(field)),
    );
    const auditIntent = await auditService.beginRequiredAction({
        userId: req.user._id,
        action: AUDIT_ACTIONS.ATTENDANCE_UPDATE,
        target: { type: 'Attendance', id: req.params.id },
        metadata: { reason: req.body.reason, requested_changes: requestedChanges },
        req,
    });
    let result;
    try {
        result = await attendanceService.updateAttendance(req.params.id, req.body, { includeAuditSnapshot: true });
    } catch (error) {
        await auditService.completeRequiredAction(auditIntent._id, {
            reason: req.body.reason,
            requested_changes: requestedChanges,
            outcome: 'failed',
            failure: String(error.message || 'Attendance update failed').slice(0, 300),
        });
        throw error;
    }
    const { attendance, before, after } = result;
    await auditService.completeRequiredAction(auditIntent._id, {
        reason: req.body.reason,
        fields: Object.keys(requestedChanges),
        before,
        after,
        outcome: 'succeeded',
    });
    res.json({
        success: true,
        message: 'Attendance updated successfully',
        data: attendance,
    });
});

const deleteAttendance = asyncHandler(async (req, res) => {
    await checkTarget(req, true);
    await attendanceService.deleteAttendance(req.params.id);
    await auditService.logAction({
        userId: req.user._id,
        action: AUDIT_ACTIONS.ATTENDANCE_DELETE,
        target: { type: 'Attendance', id: req.params.id },
        req,
    });
    res.status(204).send();
});

const dailyReport = asyncHandler(async (req, res) => {
    const result = await attendanceService.dailyReport(req.query.date, await scope.filterFor(req.user));
    res.json({
        success: true,
        data: result,
    });
});

const monthlyReport = asyncHandler(async (req, res) => {
    const result = await attendanceService.monthlyReport(req.query.year, req.query.month, await scope.filterFor(req.user));
    res.json({
        success: true,
        data: result,
    });
});

/**
 * [INTERNAL] Nhận attendance record được push từ attendance-service.
 * Dùng upsert để tránh duplicate nếu sync chạy 2 lần.
 * Chỉ được gọi từ attendance-service với x-sync-secret header.
 */
const syncFromDevice = asyncHandler(async (req, res) => {
    const { employee_id, check_in, check_out, event_id } = req.body;

    if (!employee_id || !check_in) {
        return res.status(400).json({ success: false, message: 'employee_id and check_in are required' });
    }

    const { InboxEvent } = require('../models');
    if (event_id) {
        const existingEvent = await InboxEvent.findOne({ event_id });
        if (existingEvent) {
            return res.status(200).json({
                success: true,
                message: 'Event already processed (idempotent)',
                data: existingEvent.payload,
                idempotent: true,
            });
        }
    }

    const attendance = await attendanceService.syncFromDevice(req.body);

    if (event_id) {
        try {
            await InboxEvent.create({
                event_id,
                event_type: check_out ? 'attendance.checked_out' : 'attendance.checked_in',
                payload: attendance,
            });
        } catch (err) {
            if (err.code === 11000) {
                // Giai đoạn 3: Bắt duplicate key khi có 2 request đồng thời cùng event_id
                const existing = await InboxEvent.findOne({ event_id });
                return res.status(200).json({
                    success: true,
                    message: 'Event already processed (idempotent)',
                    data: existing?.payload || attendance,
                    idempotent: true,
                });
            }
            throw err;
        }
    }

    // Broadcast realtime event qua Socket.IO singleton
    try {
        socketManager.getIo().emit('attendance:update', {
            employee_id: attendance.employee_id,
            action: check_out ? 'check-out' : 'check-in',
            timestamp: new Date(),
        });
    } catch (_) {
        // Socket.IO chưa khởi tạo (ví dụ trong môi trường test) — bỏ qua
    }

    res.status(200).json({ success: true, data: attendance });
});

const getSuspicious = asyncHandler(async (req, res) => {
    const result = await attendanceService.getSuspiciousAttendances(await scopedQuery(req));
    res.json({
        success: true,
        data: result,
    });
});

const reviewAttendance = asyncHandler(async (req, res) => {
    const result = await attendanceService.reviewAttendance(req.params.id, req.body, req.user._id, req.user);
    await auditService.logAction({ userId: req.user._id, action: 'ATTENDANCE_REVIEW',
        target: { type: 'Attendance', id: result._id }, metadata: { decision: result.review_status, reason: result.review_reason }, req });
    res.json({
        success: true,
        message: 'Attendance review processed successfully',
        data: result,
    });
});

/**
 * POST /api/v1/attendance/detect-missing-checkouts
 * Kích hoạt thủ công job phát hiện missing checkout — dành cho HR/Admin/Manager.
 * Trả về số bản ghi đã được cập nhật và danh sách ID tương ứng.
 */
const detectMissingCheckoutsHandler = asyncHandler(async (req, res) => {
    const result = await detectMissingCheckouts(await scope.filterFor(req.user));
    res.json({
        success: true,
        data: result,
    });
});

const unassignedShiftsReport = asyncHandler(async (req, res) => {
    const result = await attendanceService.getUnassignedShiftsReport(await scopedQuery(req));
    res.json({
        success: true,
        data: result,
    });
});

module.exports = {
    checkIn,
    checkOut,
    getHistory,
    getAttendance,
    createAttendance,
    updateAttendance,
    deleteAttendance,
    dailyReport,
    monthlyReport,
    syncFromDevice,
    getSuspicious,
    reviewAttendance,
    detectMissingCheckoutsHandler,
    unassignedShiftsReport,
};
