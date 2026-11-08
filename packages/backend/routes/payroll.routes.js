const express = require('express');
const payrollController = require('../controllers/payroll.controller');
const { MANAGEMENT_ROLES } = require('../constants/roles');
const { authenticate, authorize } = require('../middlewares/auth.middleware');
const validate = require('../middlewares/validate.middleware');
const {
    generatePayrollSchema,
    generateBulkPayrollSchema,
    generateAllPayrollSchema,
    batchSummaryQuerySchema,
} = require('../validators/payroll.validator');

const router = express.Router();

// All payroll workflow routes require authentication
router.use(authenticate);

// Thống kê đợt tính lương: số nhân viên đã có bảng lương vs chưa tính trong kỳ (chống trùng lặp) — Management only
router.get('/batch-summary', authorize(...MANAGEMENT_ROLES), validate(batchSummaryQuerySchema, 'query'), payrollController.getBatchSummary);

// Tính lương toàn bộ nhân viên (tự động lọc người đã có bảng lương nếu skipExisting=true) — Management only
router.post('/generate-all', authorize(...MANAGEMENT_ROLES), validate(generateAllPayrollSchema), payrollController.generateAllPayroll);

// Single employee payroll generation (synchronous) — Management only
router.post('/generate', authorize(...MANAGEMENT_ROLES), validate(generatePayrollSchema), payrollController.generatePayroll);

// Bulk payroll generation via BullMQ queue (async — returns jobId) — Management only
router.post('/generate-bulk', authorize(...MANAGEMENT_ROLES), validate(generateBulkPayrollSchema), payrollController.generateBulkPayroll);

// Check status of a bulk payroll job — Management only
router.get('/jobs/:jobId', authorize(...MANAGEMENT_ROLES), payrollController.getJobStatus);

// Finalize (chốt) một bảng lương: Draft → Finalized — Management only
router.post('/:id/finalize', authorize(...MANAGEMENT_ROLES), payrollController.finalizePayroll);

module.exports = router;
