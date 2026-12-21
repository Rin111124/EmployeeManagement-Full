const mongoose = require('mongoose');

const { Schema } = mongoose;

const attendanceDisputeSchema = new Schema(
    {
        employee_id: {
            type: Schema.Types.ObjectId,
            ref: 'Employee',
            required: true,
            index: true,
        },
        attendance_id: {
            type: Schema.Types.ObjectId,
            ref: 'Attendance',
            default: null,
            index: true,
        },
        work_date: {
            type: Date,
            required: true,
        },
        dispute_type: {
            type: String,
            required: true,
            enum: ['missing_check_in', 'missing_check_out', 'wrong_time', 'wrong_shift', 'device_error', 'other'],
            default: 'wrong_time',
        },
        proposed_check_in: {
            type: Date,
            default: null,
        },
        proposed_check_out: {
            type: Date,
            default: null,
        },
        reason: {
            type: String,
            required: true,
            trim: true,
        },
        evidence: {
            type: String,
            trim: true,
            default: '',
        },
        status: {
            type: String,
            required: true,
            enum: ['Pending', 'Approved', 'Rejected', 'Cancelled'],
            default: 'Pending',
            index: true,
        },
        original_times: {
            type: new Schema({ check_in: Date, check_out: Date }, { _id: false }),
            default: undefined,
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
            default: null,
        },
    },
    {
        timestamps: true,
        collection: 'attendance_disputes',
    }
);

attendanceDisputeSchema.index({ employee_id: 1, work_date: 1 });
attendanceDisputeSchema.index({ status: 1, createdAt: -1 });

module.exports = mongoose.models.AttendanceDispute || mongoose.model('AttendanceDispute', attendanceDisputeSchema);

