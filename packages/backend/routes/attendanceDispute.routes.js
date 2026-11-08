const express = require('express');
const attendanceDisputeController = require('../controllers/attendanceDispute.controller');
const { MANAGEMENT_ROLES } = require('../constants/roles');
const { authenticate, authorize } = require('../middlewares/auth.middleware');
const validate = require('../middlewares/validate.middleware');
const {
    idParamSchema,
    createDisputeSchema,
    reviewDisputeSchema,
    listDisputeQuerySchema,
} = require('../validators/attendanceDispute.validator');

const router = express.Router();

router.use(authenticate);

router
    .route('/')
    .get(validate(listDisputeQuerySchema, 'query'), attendanceDisputeController.listDisputes)
    .post(validate(createDisputeSchema), attendanceDisputeController.createDispute);

router.get('/:id', validate(idParamSchema, 'params'), attendanceDisputeController.getDispute);
router.post('/:id/cancel', validate(idParamSchema, 'params'), attendanceDisputeController.cancelDispute);

router.post(
    '/:id/approve',
    authorize(...MANAGEMENT_ROLES),
    validate(idParamSchema, 'params'),
    validate(reviewDisputeSchema),
    attendanceDisputeController.approveDispute,
);

router.post(
    '/:id/reject',
    authorize(...MANAGEMENT_ROLES),
    validate(idParamSchema, 'params'),
    validate(reviewDisputeSchema),
    attendanceDisputeController.rejectDispute,
);

module.exports = router;

