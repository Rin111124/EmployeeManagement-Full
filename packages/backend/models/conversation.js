const mongoose = require('mongoose');

const memberSchema = new mongoose.Schema(
    {
        employee_id: {
            type: mongoose.Schema.Types.ObjectId,
            ref: 'Employee',
            required: true,
        },
        role: {
            type: String,
            enum: ['admin', 'member'],
            default: 'member',
        },
        title: {
            type: String,
            trim: true,
            default: 'Thành viên',
        },
        is_leader: {
            type: Boolean,
            default: false,
        },
        joined_at: {
            type: Date,
            default: Date.now,
        },
        last_read_at: {
            type: Date,
            default: Date.now,
        },
    },
    { _id: false }
);

const conversationSchema = new mongoose.Schema(
    {
        type: {
            type: String,
            enum: ['direct', 'group'],
            default: 'direct',
        },
        group_type: {
            type: String,
            enum: ['department', 'team', 'line', 'shift', 'custom', 'direct'],
            default: 'custom',
        },
        title: {
            type: String,
            trim: true,
            maxlength: 200,
        },
        avatar: {
            type: String,
            trim: true,
            default: null,
        },
        created_by: {
            type: mongoose.Schema.Types.ObjectId,
            ref: 'Employee',
            required: true,
        },
        org_unit_id: {
            type: mongoose.Schema.Types.ObjectId,
            ref: 'OrganizationUnit',
            default: null,
        },
        department_name: {
            type: String,
            trim: true,
            default: null,
        },
        leader_info: {
            employee_id: {
                type: mongoose.Schema.Types.ObjectId,
                ref: 'Employee',
                default: null,
            },
            full_name: {
                type: String,
                trim: true,
                default: '',
            },
            title: {
                type: String,
                trim: true,
                default: '',
            },
            position: {
                type: String,
                trim: true,
                default: '',
            },
        },
        auto_created: {
            type: Boolean,
            default: false,
        },
        members: {
            type: [memberSchema],
            validate: {
                validator: function (members) {
                    return Array.isArray(members) && members.length >= 2;
                },
                message: 'A conversation must have at least 2 members.',
            },
        },
        pinned_messages: [
            {
                type: mongoose.Schema.Types.ObjectId,
                ref: 'Message',
            },
        ],
        muted_by: [
            {
                type: mongoose.Schema.Types.ObjectId,
                ref: 'Employee',
            },
        ],
        last_message: {
            content: { type: String, trim: true },
            sender_id: { type: mongoose.Schema.Types.ObjectId, ref: 'Employee' },
            sender_name: { type: String, trim: true },
            message_type: { type: String, default: 'text' },
            client_message_id: { type: String, trim: true },
            createdAt: { type: Date, default: Date.now },
        },
        last_activity_at: {
            type: Date,
            default: Date.now,
            index: true,
        },
    },
    {
        timestamps: true,
    }
);

conversationSchema.index({ 'members.employee_id': 1, last_activity_at: -1 });
conversationSchema.index({ type: 1 });

module.exports = mongoose.model('Conversation', conversationSchema);
