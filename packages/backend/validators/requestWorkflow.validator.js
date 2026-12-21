const Joi = require('joi');
const { objectId } = require('./common.validator');

const idParamSchema = Joi.object({
    id: objectId.required(),
});

const leaveSubmitSchema = Joi.object({
    type: Joi.string().trim().required(),
    start_date: Joi.date().required(),
    end_date: Joi.date().required(),
    leave_period: Joi.string().valid('morning', 'afternoon').allow(null),
    total_days: Joi.number().positive().multiple(0.5).required(),
    reason: Joi.string().trim().allow('', null),
});

const leaveUpdateSchema = Joi.object({
    type: Joi.string().trim().optional(),
    start_date: Joi.date().optional(),
    end_date: Joi.date().optional(),
    leave_period: Joi.string().valid('morning', 'afternoon').allow(null),
    total_days: Joi.number().positive().multiple(0.5).optional(),
    reason: Joi.string().trim().allow('', null).optional(),
}).min(1);

const overtimeSubmitSchema = Joi.object({
    work_date: Joi.date().required(),
    hours: Joi.number().min(0).required(),
    type: Joi.string().trim().required(),
    reason: Joi.string().trim().allow('', null),
});

const reviewSchema = Joi.object({
    review_note: Joi.string().trim().allow('', null),
});

module.exports = {
    idParamSchema,
    leaveSubmitSchema,
    leaveUpdateSchema,
    overtimeSubmitSchema,
    reviewSchema,
};
