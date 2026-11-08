const mongoose = require('mongoose');

/**
 * AttendanceChallenge Schema
 * Stores server-issued single-use challenge tokens with automatic TTL expiration (30 seconds).
 * Prevents replay attacks, pre-recorded video injection, and stale biometric assertions.
 */
const attendanceChallengeSchema = new mongoose.Schema(
    {
        challenge_token: {
            type: String,
            required: true,
            unique: true,
            index: true,
        },
        device_id: {
            type: String,
            required: true,
            index: true,
        },
        expires_at: {
            type: Date,
            required: true,
            expires: 0, // MongoDB TTL index: Document is automatically removed when current time passes expires_at
        },
        used: {
            type: Boolean,
            default: false,
            index: true,
        },
        used_at: {
            type: Date,
            default: null,
        },
        action_required: {
            type: String,
            enum: ['none', 'blink', 'turn_left', 'turn_right', 'nod'],
            default: 'none',
        },
    },
    {
        timestamps: { createdAt: 'created_at', updatedAt: 'updated_at' },
    }
);

// Compound index for fast lookup of valid, unexpired, unused challenges for a device
attendanceChallengeSchema.index({ challenge_token: 1, device_id: 1, used: 1 });

module.exports = mongoose.model('AttendanceChallenge', attendanceChallengeSchema);
