const Joi = require('joi');
const { objectId, paginationQuery } = require('./common.validator');

const idParamSchema = Joi.object({
    id: objectId.required(),
});

const createDisputeSchema = Joi.object({
    attendance_id: objectId.allow(null, '').optional(),
    work_date: Joi.date().required(),
    dispute_type: Joi.string()
        .valid('missing_check_in', 'missing_check_out', 'wrong_time', 'wrong_shift', 'device_error', 'other')
        .default('wrong_time'),
    proposed_check_in: Joi.date().allow(null, '').optional(),
    proposed_check_out: Joi.date().allow(null, '').optional(),
    reason: Joi.string().trim().required(),
    evidence: Joi.string().trim().allow('', null).optional(),
});

const reviewDisputeSchema = Joi.object({
    review_note: Joi.string().trim().allow('', null).optional(),
});

const listDisputeQuerySchema = Joi.object({
    ...paginationQuery,
    status: Joi.string().valid('Pending', 'Approved', 'Rejected', 'Cancelled').optional(),
    employee_id: objectId.optional(),
    from: Joi.date().optional(),
    to: Joi.date().optional(),
});

module.exports = {
    idParamSchema,
    createDisputeSchema,
    reviewDisputeSchema,
    listDisputeQuerySchema,
};

