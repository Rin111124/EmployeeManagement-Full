const Joi = require('joi');
const { objectId, paginationQuery } = require('./common.validator');

const idParamSchema = Joi.object({
    id: objectId.required(),
});

const createGrievanceSchema = Joi.object({
    title: Joi.string().trim().required(),
    category: Joi.string()
        .valid('salary', 'attendance', 'workplace', 'conflict', 'policy', 'other')
        .default('other'),
    priority: Joi.string()
        .valid('low', 'medium', 'high', 'urgent')
        .default('medium'),
    content: Joi.string().trim().required(),
    attachments: Joi.array().items(Joi.string().trim()).default([]),
});

const addCommentSchema = Joi.object({
    message: Joi.string().trim().required(),
    attachments: Joi.array().items(Joi.string().trim()).default([]),
});

const updateGrievanceStatusSchema = Joi.object({
    status: Joi.string()
        .valid('Submitted', 'Assigned', 'InProgress', 'WaitingForEmployee', 'Resolved', 'Closed')
        .required(),
    assigned_to: objectId.allow(null).optional(),
    resolution_note: Joi.string().trim().allow('', null).optional(),
});

const listGrievanceQuerySchema = Joi.object({
    ...paginationQuery,
    status: Joi.string().valid('Submitted', 'Assigned', 'InProgress', 'WaitingForEmployee', 'Resolved', 'Closed').optional(),
    category: Joi.string().valid('salary', 'attendance', 'workplace', 'conflict', 'policy', 'other').optional(),
    priority: Joi.string().valid('low', 'medium', 'high', 'urgent').optional(),
    employee_id: objectId.optional(),
});

module.exports = {
    idParamSchema,
    createGrievanceSchema,
    addCommentSchema,
    updateGrievanceStatusSchema,
    listGrievanceQuerySchema,
};

