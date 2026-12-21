const mongoose = require('mongoose');

const attendanceSchema = new mongoose.Schema({
    sync_event_id: { type: String, index: true, sparse: true },
    scan_keys: { type: [String], default: undefined, unique: true, sparse: true },
    method: { type: String, default: 'face' },
    employee_id: {
        type: String,
        required: true,
        index: true
    },
    device_id: {
        type: String,
        required: true
    },
    /**
     * P1-PAY-01 Timezone Convention:
     * Check-in/check-out timestamps are stored strictly in UTC (Date.now).
     * Timezone conversion to 'Asia/Ho_Chi_Minh' (UTC+7) is performed at the boundary / admin sync layer.
     */
    check_in: {
        type: Date,
        default: Date.now
    },
    // A missed exit can be retired without inventing a checkout time.
    pairing_closed: { type: Boolean, default: false },
    check_out: {
        type: Date
    },
    status: {
        type: String,
        enum: ['present', 'late', 'early_leave', 'absent', 'pending_review'],
        default: 'present'
    },
    review_status: {
        type: String,
        enum: ['none', 'pending', 'approved', 'rejected'],
        default: 'none',
        index: true,
    },
    review_reason: {
        type: String,
        default: null,
    },
    is_offline: {
        type: Boolean,
        default: false,
        index: true,
    },
    offline_captured_at: {
        type: Date,
        default: null,
    },
    challenge_token: {
        type: String,
        default: null,
    },
    confidence: {
        type: Number, // AI confidence score
        min: 0,
        max: 1
    },
    face_log: {
        type: mongoose.Schema.Types.ObjectId,
        ref: 'FaceLog'
    }
}, {
    timestamps: true
});

attendanceSchema.index({ employee_id: 1 }, {
    name: 'one_active_scan_per_employee', unique: true,
    partialFilterExpression: { check_out: null, pairing_closed: false },
});

module.exports = mongoose.model('Attendance', attendanceSchema);
