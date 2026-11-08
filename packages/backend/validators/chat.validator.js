const Joi = require('joi');
const { objectId } = require('./common.validator');

const idParamSchema = Joi.object({
    id: objectId.required(),
});

const memberParamSchema = Joi.object({
    id: objectId.required(),
    memberId: objectId.required(),
});

const reactionParamSchema = Joi.object({
    id: objectId.required(),
    messageId: objectId.required(),
});

const createDirectSchema = Joi.object({
    recipient_employee_id: objectId.required(),
});

const createGroupSchema = Joi.object({
    title: Joi.string().trim().min(2).max(200).required(),
    member_employee_ids: Joi.array().items(objectId).min(1).required(),
    org_unit_id: objectId.allow(null).optional(),
    avatar: Joi.string().uri().allow(null, '').optional(),
});

const sendMessageSchema = Joi.object({
    content: Joi.string().trim().min(1).max(3000).required(),
    message_type: Joi.string().valid('text', 'image', 'file', 'system').default('text'),
    client_message_id: Joi.string().trim().max(100).optional(),
    reply_to: objectId.allow(null).optional(),
    attachments: Joi.array().items(
        Joi.object({
            url: Joi.string().uri().required(),
            file_name: Joi.string().trim().max(255).allow('').optional(),
            file_size: Joi.number().min(0).max(50 * 1024 * 1024).optional(),
            mime_type: Joi.string().trim().max(100).allow('').optional(),
        })
    ).max(10).optional(),
});

const listMessagesQuerySchema = Joi.object({
    limit: Joi.number().integer().min(1).max(100).default(50),
    before: Joi.date().iso().optional(),
});

const markDeliveredSchema = Joi.object({
    message_ids: Joi.array().items(objectId).min(1).max(100).required(),
});

const searchMessagesQuerySchema = Joi.object({
    q: Joi.string().trim().min(1).max(100).required(),
    limit: Joi.number().integer().min(1).max(100).default(30),
    page: Joi.number().integer().min(1).default(1),
});

const addMembersSchema = Joi.object({
    member_employee_ids: Joi.array().items(objectId).min(1).required(),
});

const updateGroupSchema = Joi.object({
    title: Joi.string().trim().min(2).max(200).optional(),
    avatar: Joi.string().uri().allow(null, '').optional(),
});

const reactionSchema = Joi.object({
    emoji: Joi.string().trim().min(1).max(10).required(),
});

module.exports = {
    idParamSchema,
    memberParamSchema,
    reactionParamSchema,
    createDirectSchema,
    createGroupSchema,
    sendMessageSchema,
    listMessagesQuerySchema,
    markDeliveredSchema,
    searchMessagesQuerySchema,
    addMembersSchema,
    updateGroupSchema,
    reactionSchema,
};
