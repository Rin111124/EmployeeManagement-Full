const mongoose = require('mongoose');

/**
 * AttestationNonce Schema
 * Persists used nonces from biometric AI attestations to prevent replay attacks across
 * process restarts, load balancers, and horizontal scaling.
 * Retains records for 180 seconds (exceeding MAX_ATTESTATION_AGE_MS = 120s) before TTL cleanup.
 */
const attestationNonceSchema = new mongoose.Schema(
    {
        nonce: {
            type: String,
            required: true,
            unique: true,
            index: true,
        },
        device_id: {
            type: String,
            default: null,
            index: true,
        },
        expires_at: {
            type: Date,
            required: true,
            expires: 0, // MongoDB TTL index auto-deletes expired records
        },
    },
    {
        timestamps: { createdAt: 'created_at' },
    }
);

module.exports = mongoose.model('AttestationNonce', attestationNonceSchema);
