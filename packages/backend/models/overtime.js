const mongoose = require('mongoose');
const { REQUEST_STATUS } = require('../constants/workflow');
const { overtimeType } = require('../utils/overtime');

const { Schema } = mongoose;

const overtimeSchema = new Schema(
    {
        employee_id: {
            type: Schema.Types.ObjectId,
            ref: 'Employee',
            required: true,
            index: true,
        },
        work_date: {
            type: Date,
            required: true,
        },
        hours: {
            type: Number,
            required: true,
            min: 0,
        },
        type: {
            type: String,
            required: true,
            trim: true,
            set: value => overtimeType(value) ?? value,
            // Hydration skips setters. Pending legacy rows must remain cancellable
            // or rejectable, including imports with an unrecognized type.
            validate(value) {
                return Boolean(overtimeType(value)) || (this.isNew === false && !this.isModified('type') &&
                    [REQUEST_STATUS.CANCELLED, REQUEST_STATUS.REJECTED].includes(this.status));
            },
        },
        status: {
            type: String,
            required: true,
            enum: Object.values(REQUEST_STATUS),
            default: REQUEST_STATUS.PENDING,
            trim: true,
        },
        reason: {
            type: String,
            trim: true,
        },
        reviewed_by: {
            type: Schema.Types.ObjectId,
            ref: 'User',
            default: null,
        },
        reviewed_at: {
            type: Date,
            default: null,
        },
        review_note: {
            type: String,
            trim: true,
        },
    },
    {
        timestamps: true,
        collection: 'overtime',
        // Older records remain untouched when listed in the web and Expo apps.
        toJSON: {
            transform(_doc, row) {
                if (row.type) row.type = overtimeType(row.type) ?? row.type;
                return row;
            },
        },
    }
);

overtimeSchema.index({ employee_id: 1, work_date: 1 });

module.exports = mongoose.models.Overtime || mongoose.model('Overtime', overtimeSchema);
