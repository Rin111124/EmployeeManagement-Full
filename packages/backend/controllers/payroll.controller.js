const { AUDIT_ACTIONS } = require('../constants/auditActions');
const auditService = require('../services/audit.service');
const payrollService = require('../services/payroll.service');
const asyncHandler = require('../utils/asyncHandler');
const logger = require('../utils/logger');

/**
 * POST /api/v1/payroll/generate
 * Generate payroll cho một nhân viên (synchronous — dùng cho single-employee).
 */
const generatePayroll = asyncHandler(async (req, res) => {
    const payroll = await payrollService.generatePayroll(req.body, req.user._id);
    await auditService.logAction({
        userId: req.user._id,
        action: AUDIT_ACTIONS.PAYROLL_GENERATE,
        target: { type: 'Payroll', id: payroll._id },
        metadata: {
            employee_id: req.body.employee_id,
            month: req.body.month,
            year: req.body.year,
        },
        req,
    });
    res.status(201).json({
        success: true,
        message: 'Payroll generated successfully',
        data: payroll,
    });
});

/**
 * POST /api/v1/payroll/generate-bulk
 * Enqueue payroll generation cho nhiều nhân viên vào BullMQ queue.
 * Trả về jobId ngay lập tức — client poll GET /jobs/:jobId để kiểm tra progress.
 *
 * Body: { employeeIds: string[], month: number, year: number, finalize?: boolean, deduction?: number }
 */
const generateBulkPayroll = asyncHandler(async (req, res) => {
    let payrollQueue;
    try {
        const { getPayrollQueue } = require('../queues/payroll.queue');
        payrollQueue = await getPayrollQueue();
    } catch (err) {
        logger.warn('BullMQ queue unavailable — Redis may not be running', { error: err.message });
        return res.status(503).json({
            success: false,
            message: 'Bulk payroll service unavailable. Please ensure Redis is running.',
        });
    }

    const { employeeIds, month, year, finalize = false, deduction = 0 } = req.body;

    if (!Array.isArray(employeeIds) || employeeIds.length === 0) {
        return res.status(400).json({
            success: false,
            message: 'employeeIds must be a non-empty array',
        });
    }

    const job = await payrollQueue.add('generate-bulk', {
        employeeIds,
        month,
        year,
        finalize,
        include_statutory_deductions: req.body.include_statutory_deductions,
        deduction,
        actorId: req.user._id.toString(),
    });

    logger.info('Payroll bulk job enqueued', {
        jobId: job.id,
        employeeCount: employeeIds.length,
        month,
        year,
        actorId: req.user._id,
    });

    res.status(202).json({
        success: true,
        message: `Payroll generation queued for ${employeeIds.length} employee(s)`,
        data: {
            jobId: job.id,
            employeeCount: employeeIds.length,
            month,
            year,
            statusUrl: `/api/v1/payroll/jobs/${job.id}`,
        },
    });
});

/**
 * GET /api/v1/payroll/jobs/:jobId
 * Kiểm tra trạng thái của một bulk payroll job.
 * Returns: { state, progress, result, failedReason }
 */
const getJobStatus = asyncHandler(async (req, res) => {
    const { jobId } = req.params;

    let payrollQueue;
    try {
        const { getPayrollQueue } = require('../queues/payroll.queue');
        payrollQueue = await getPayrollQueue();
    } catch (err) {
        return res.status(503).json({
            success: false,
            message: 'Bulk payroll service unavailable. Please ensure Redis is running.',
        });
    }

    const job = await payrollQueue.getJob(jobId);

    if (!job) {
        return res.status(404).json({
            success: false,
            message: `Job ${jobId} not found`,
        });
    }

    const state = await job.getState();
    const progress = job.progress;
    const result = job.returnvalue;
    const failedReason = job.failedReason;

    res.status(200).json({
        success: true,
        data: {
            jobId: job.id,
            state,          // 'waiting' | 'active' | 'completed' | 'failed' | 'delayed'
            progress,       // 0–100
            result: result || null,
            failedReason: failedReason || null,
            createdAt: new Date(job.timestamp),
            processedAt: job.processedOn ? new Date(job.processedOn) : null,
            finishedAt: job.finishedOn ? new Date(job.finishedOn) : null,
        },
    });
});

/**
 * GET /api/v1/payroll/batch-summary?month=...&year=...
 * Lấy thống kê số nhân viên đã có bảng lương vs chưa có bảng lương trong kỳ để kiểm tra chống trùng lặp.
 */
const getBatchSummary = asyncHandler(async (req, res) => {
    const { month, year } = req.query;
    const summary = await payrollService.getBatchPayrollSummary(Number(month), Number(year));
    res.status(200).json({
        success: true,
        data: summary,
    });
});

/**
 * POST /api/v1/payroll/generate-all
 * Tính lương cho toàn bộ nhân viên trong công ty.
 * Tự động lọc ra những ai đã có bảng lương nếu skipExisting = true để không tính trùng lặp.
 */
const generateAllPayroll = asyncHandler(async (req, res) => {
    const result = await payrollService.generateAllPayroll(req.body, req.user._id);
    await auditService.logAction({
        userId: req.user._id,
        action: AUDIT_ACTIONS.PAYROLL_GENERATE,
        target: { type: 'PayrollBatch', id: null },
        metadata: {
            batch_period: `${req.body.year}-${req.body.month}`,
            month: req.body.month,
            year: req.body.year,
            mode: result.mode,
            skipExisting: req.body.skipExisting,
            totalActiveEmployees: result.totalActiveEmployees,
            alreadyProcessedCount: result.alreadyProcessedCount,
            eligibleCount: result.eligibleCount,
            processedCount: result.processedCount,
            succeededCount: result.succeededCount,
            failedCount: result.failedCount,
            skippedCount: result.skippedCount,
            ineligibleCount: result.ineligibleCount,
            totals: result.totals,
        },
        req,
    });
    res.status(200).json({
        success: true,
        message: `Đã xử lý tính lương: ${result.succeededCount} thành công (${result.mode}), ${result.skippedCount} bỏ qua (đã có), ${result.ineligibleCount} thiếu hợp đồng, ${result.failedCount} lỗi.`,
        data: result,
    });
});

/**
 * POST /api/v1/payroll/:id/finalize
 * Chốt (Finalize) một bảng lương từ trạng thái Draft → Finalized.
 * Sau khi Finalized, bảng lương không thể tái tính (chỉ điều chỉnh qua PayrollAdjustment).
 */
const finalizePayroll = asyncHandler(async (req, res) => {
    const payroll = await payrollService.finalizePayroll(req.params.id, req.user._id, req);
    res.status(200).json({
        success: true,
        message: 'Payroll finalized successfully',
        data: payroll,
    });
});

const { Payroll, PayrollAdjustment } = require('../models');
const guard = require('../services/periodGuard');
const AppError = require('../utils/AppError');
const scope = require('../services/employeeScope');

const listAdjustments = asyncHandler(async (req, res) => {
    const data = await PayrollAdjustment.find({ payroll_id: req.params.id }).sort({ createdAt: -1 }).lean();
    res.json({ success: true, data });
});

const requestAdjustment = asyncHandler(async (req, res) => {
    const payroll = await Payroll.findById(req.params.id);
    if (!payroll) throw new AppError('Payroll not found', 404);
    if (payroll.status !== 'Finalized') throw new AppError('Regenerate a draft instead of adjusting it', 409);
    const data = await payrollService.createPayrollAdjustment({ ...req.body, payroll_id: payroll._id }, req.user._id, req);
    res.status(201).json({ success: true, data });
});

function decideAdjustment(approve) {
    return asyncHandler(async (req, res) => {
        const row = await PayrollAdjustment.findById(req.params.id);
        if (!row) throw new AppError('Adjustment not found', 404);
        await scope.check(req.user, row.employee_id, true);
        if (String(row.created_by) === String(req.user._id)) throw new AppError('A different reviewer is required', 403);
        const data = await guard.withLocks([row.employee_id], () => approve
            ? payrollService.approvePayrollAdjustment(row._id, req.user._id, req)
            : payrollService.rejectPayrollAdjustment(row._id, req.user._id, req.body.reason, req));
        res.json({ success: true, data });
    });
}

module.exports = {
    requestAdjustment, listAdjustments, approveAdjustment: decideAdjustment(true), rejectAdjustment: decideAdjustment(false),
    generatePayroll,
    generateBulkPayroll,
    getJobStatus,
    getBatchSummary,
    generateAllPayroll,
    finalizePayroll,
};
