const express = require('express');
const grievanceController = require('../controllers/grievance.controller');
const { MANAGEMENT_ROLES } = require('../constants/roles');
const { authenticate, authorize } = require('../middlewares/auth.middleware');
const validate = require('../middlewares/validate.middleware');
const {
    idParamSchema,
    createGrievanceSchema,
    addCommentSchema,
    updateGrievanceStatusSchema,
    listGrievanceQuerySchema,
} = require('../validators/grievance.validator');

const router = express.Router();

router.use(authenticate);

router
    .route('/')
    .get(validate(listGrievanceQuerySchema, 'query'), grievanceController.listGrievances)
    .post(validate(createGrievanceSchema), grievanceController.createGrievance);

router.get('/:id', validate(idParamSchema, 'params'), grievanceController.getGrievance);
router.post('/:id/comments', validate(idParamSchema, 'params'), validate(addCommentSchema), grievanceController.addComment);

router.patch(
    '/:id/status',
    authorize(...MANAGEMENT_ROLES),
    validate(idParamSchema, 'params'),
    validate(updateGrievanceStatusSchema),
    grievanceController.updateStatus,
);

module.exports = router;

