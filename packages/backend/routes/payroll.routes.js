const express = require('express');
const payrollController = require('../controllers/payroll.controller');
const { PAYROLL_ROLES } = require('../constants/roles');
const { authenticate, authorize } = require('../middlewares/auth.middleware');
const validate = require('../middlewares/validate.middleware');
const {
    generatePayrollSchema,
    generateBulkPayrollSchema,
    generateAllPayrollSchema,
    batchSummaryQuerySchema,
} = require('../validators/payroll.validator');

const router = express.Router();
const Joi = require('joi');
const { idParamSchema } = require('../validators/common.validator');

// All payroll workflow routes require authentication
router.use(authenticate);

// Thống kê đợt tính lương: số nhân viên đã có bảng lương vs chưa tính trong kỳ (chống trùng lặp) — Admin and HR only
router.get('/batch-summary', authorize(...PAYROLL_ROLES), validate(batchSummaryQuerySchema, 'query'), payrollController.getBatchSummary);

// Tính lương toàn bộ nhân viên (tự động lọc người đã có bảng lương nếu skipExisting=true) — Admin and HR only
router.post('/generate-all', authorize(...PAYROLL_ROLES), validate(generateAllPayrollSchema), payrollController.generateAllPayroll);

// Single employee payroll generation (synchronous) — Admin and HR only
router.post('/generate', authorize(...PAYROLL_ROLES), validate(generatePayrollSchema), payrollController.generatePayroll);

// Bulk payroll generation via BullMQ queue (async — returns jobId) — Admin and HR only
router.post('/generate-bulk', authorize(...PAYROLL_ROLES), validate(generateBulkPayrollSchema), payrollController.generateBulkPayroll);

// Check status of a bulk payroll job — Admin and HR only
router.get('/jobs/:jobId', authorize(...PAYROLL_ROLES), payrollController.getJobStatus);

// Finalize (chốt) một bảng lương: Draft → Finalized — Admin and HR only
router.post('/:id/finalize', authorize(...PAYROLL_ROLES), payrollController.finalizePayroll);

const restricted = [authorize(...PAYROLL_ROLES), validate(idParamSchema, 'params')];
const adjustment = Joi.object({
    adjustment_type: Joi.string().valid('Bonus', 'Deduction', 'Correction', 'Allowance', 'Retroactive').default('Correction'),
    amount: Joi.number().invalid(0).required(),
    reason: Joi.string().trim().max(1000).required(),
});
router.get('/:id/adjustments', ...restricted, payrollController.listAdjustments);
router.post('/:id/adjustments', ...restricted, validate(adjustment), payrollController.requestAdjustment);
router.post('/adjustments/:id/approve', ...restricted, payrollController.approveAdjustment);
router.post('/adjustments/:id/reject', ...restricted,
    validate(Joi.object({ reason: Joi.string().trim().max(1000).required() })), payrollController.rejectAdjustment);

module.exports = router;
