const mongoose = require('mongoose');

const { Schema } = mongoose;

const commentSchema = new Schema(
    {
        sender_id: {
            type: Schema.Types.ObjectId,
            ref: 'User',
            required: true,
        },
        sender_name: {
            type: String,
            required: true,
            trim: true,
        },
        sender_role: {
            type: String,
            trim: true,
            default: 'Employee',
        },
        message: {
            type: String,
            required: true,
            trim: true,
        },
        attachments: {
            type: [String],
            default: [],
        },
    },
    {
        timestamps: true,
    }
);

const grievanceSchema = new Schema(
    {
        employee_id: {
            type: Schema.Types.ObjectId,
            ref: 'Employee',
            required: true,
            index: true,
        },
        title: {
            type: String,
            required: true,
            trim: true,
        },
        category: {
            type: String,
            required: true,
            enum: ['salary', 'attendance', 'workplace', 'conflict', 'policy', 'other'],
            default: 'other',
        },
        priority: {
            type: String,
            required: true,
            enum: ['low', 'medium', 'high', 'urgent'],
            default: 'medium',
        },
        content: {
            type: String,
            required: true,
            trim: true,
        },
        status: {
            type: String,
            required: true,
            enum: ['Submitted', 'Assigned', 'InProgress', 'WaitingForEmployee', 'Resolved', 'Closed'],
            default: 'Submitted',
            index: true,
        },
        assigned_to: {
            type: Schema.Types.ObjectId,
            ref: 'User',
            default: null,
        },
        attachments: {
            type: [String],
            default: [],
        },
        comments: {
            type: [commentSchema],
            default: [],
        },
        resolution_note: {
            type: String,
            trim: true,
            default: null,
        },
        resolved_at: {
            type: Date,
            default: null,
        },
    },
    {
        timestamps: true,
        collection: 'grievances',
    }
);

grievanceSchema.index({ employee_id: 1, status: 1 });
grievanceSchema.index({ status: 1, createdAt: -1 });

module.exports = mongoose.models.Grievance || mongoose.model('Grievance', grievanceSchema);

