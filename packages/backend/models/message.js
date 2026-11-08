const mongoose = require('mongoose');

const readReceiptSchema = new mongoose.Schema(
    {
        employee_id: {
            type: mongoose.Schema.Types.ObjectId,
            ref: 'Employee',
            required: true,
        },
        read_at: {
            type: Date,
            default: Date.now,
        },
    },
    { _id: false }
);

const deliveryReceiptSchema = new mongoose.Schema(
    {
        employee_id: {
            type: mongoose.Schema.Types.ObjectId,
            ref: 'Employee',
            required: true,
        },
        delivered_at: {
            type: Date,
            default: Date.now,
        },
    },
    { _id: false }
);

const attachmentSchema = new mongoose.Schema(
    {
        url: { type: String, required: true },
        file_name: { type: String, default: '' },
        file_size: { type: Number, default: 0 },
        mime_type: { type: String, default: '' },
    },
    { _id: false }
);

const reactionSchema = new mongoose.Schema(
    {
        employee_id: {
            type: mongoose.Schema.Types.ObjectId,
            ref: 'Employee',
            required: true,
        },
        emoji: {
            type: String,
            required: true,
            trim: true,
        },
        created_at: {
            type: Date,
            default: Date.now,
        },
    },
    { _id: false }
);

const messageSchema = new mongoose.Schema(
    {
        conversation_id: {
            type: mongoose.Schema.Types.ObjectId,
            ref: 'Conversation',
            required: true,
            index: true,
        },
        sender_id: {
            type: mongoose.Schema.Types.ObjectId,
            ref: 'Employee',
            required: true,
            index: true,
        },
        client_message_id: {
            type: String,
            trim: true,
            default: null,
        },
        content: {
            type: String,
            required: true,
            trim: true,
            maxlength: 3000,
        },
        message_type: {
            type: String,
            enum: ['text', 'image', 'file', 'system'],
            default: 'text',
        },
        status: {
            type: String,
            enum: ['pending', 'sent', 'delivered', 'read', 'failed'],
            default: 'sent',
            index: true,
        },
        reply_to: {
            type: mongoose.Schema.Types.ObjectId,
            ref: 'Message',
            default: null,
        },
        attachments: {
            type: [attachmentSchema],
            default: [],
        },
        reactions: {
            type: [reactionSchema],
            default: [],
        },
        delivered_to: {
            type: [deliveryReceiptSchema],
            default: [],
        },
        read_by: {
            type: [readReceiptSchema],
            default: [],
        },
    },
    {
        timestamps: true,
    }
);

messageSchema.index({ conversation_id: 1, createdAt: 1 });
messageSchema.index({ conversation_id: 1, _id: -1 });
messageSchema.index(
    { conversation_id: 1, client_message_id: 1 },
    {
        unique: true,
        partialFilterExpression: { client_message_id: { $type: 'string' } },
    }
);

module.exports = mongoose.model('Message', messageSchema);
