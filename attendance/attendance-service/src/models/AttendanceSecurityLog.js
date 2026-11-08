const mongoose = require('mongoose');

/**
 * AttendanceSecurityLog Schema
 * Audits all security-sensitive events including liveness failures, replay attacks,
 * invalid challenge attempts, and rate limit violations.
 */
const attendanceSecurityLogSchema = new mongoose.Schema(
    {
        event_type: {
            type: String,
            required: true,
            enum: [
                'LIVENESS_FAILED',
                'INVALID_CHALLENGE',
                'REPLAY_ATTACK',
                'DEVICE_MISMATCH',
                'RATE_LIMIT_EXCEEDED',
                'OFFLINE_SYNC_FLAGGED',
                'TAMPERED_ATTESTATION',
            ],
            index: true,
        },
        device_id: {
            type: String,
            default: 'unknown',
            index: true,
        },
        employee_id: {
            type: String,
            default: null,
            index: true,
        },
        reason: {
            type: String,
            required: true,
        },
        details: {
            type: mongoose.Schema.Types.Mixed,
            default: {},
        },
        ip_address: {
            type: String,
            default: null,
        },
        severity: {
            type: String,
            enum: ['low', 'medium', 'high', 'critical'],
            default: 'medium',
            index: true,
        },
    },
    {
        timestamps: { createdAt: 'created_at', updatedAt: false },
    }
);

// TTL index to automatically purge security logs older than 90 days
attendanceSecurityLogSchema.index({ created_at: 1 }, { expireAfterSeconds: 90 * 24 * 3600 });

module.exports = mongoose.model('AttendanceSecurityLog', attendanceSecurityLogSchema);
