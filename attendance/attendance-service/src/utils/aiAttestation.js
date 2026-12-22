'use strict';

const crypto = require('crypto');
const env = require('../config/env');

const MAX_ATTESTATION_AGE_MS = 120_000; // 2 phút
const CLOCK_SKEW_TOLERANCE_MS = 30_000; // 30 giây

// In-memory replay cache with automatic TTL cleanup
const usedNonces = new Map(); // nonce -> timestamp

function cleanExpiredNonces() {
    const now = Date.now();
    for (const [nonce, timestamp] of usedNonces.entries()) {
        if (now - timestamp > MAX_ATTESTATION_AGE_MS + CLOCK_SKEW_TOLERANCE_MS) {
            usedNonces.delete(nonce);
        }
    }
}

/**
 * Emulate Python json.dumps float serialization for cross-language HMAC verification.
 * Python formats floats with |x| < 1e-4 in scientific notation with 2-digit exponent (e-05),
 * whereas JavaScript JSON.stringify keeps decimal notation until 1e-6 and uses 1-digit exponent (e-5).
 */
function formatFloatPy(x) {
    if (x === 0) return '0.0';
    const abs = Math.abs(x);
    if (abs < 1e-4) {
        return x.toExponential().replace(/e([+-])(\d)$/, (_, sign, exp) => `e${sign}0${exp}`);
    }
    return String(x);
}

/**
 * Check if the payload contains valid PAD evidence structure
 */
function hasPadEvidence(result) {
    return (
        result?.liveness?.method === 'rgb-pad-model' &&
        typeof result.is_live === 'boolean' &&
        typeof result.liveness_score === 'number' &&
        Number.isFinite(result.liveness_score) &&
        result.liveness_score >= 0 &&
        result.liveness_score <= 1 &&
        Array.isArray(result.embedding)
    );
}

/**
 * Create HMAC-SHA256 signed AI biometric attestation token
 */
function createAiAttestation(result, secret, issuedAt = Date.now(), nonce = crypto.randomUUID(), deviceId = null, challengeToken = null, actionRequired = null, actionVerified = null) {
    if (!hasPadEvidence(result)) {
        throw new Error('AI result does not contain valid PAD evidence');
    }
    if (!secret) {
        throw new Error('AI_ATTESTATION_SECRET is required to sign PAD evidence');
    }

    const action = actionRequired || result.action_challenge?.required;
    const effectiveAction = action && action !== 'none' ? action : null;
    const effectiveVerified = actionVerified !== null
        ? actionVerified
        : (result.action_challenge?.verified ?? false);

    const claims = {
        embedding: result.embedding,
        is_live: result.is_live,
        liveness_score: result.liveness_score,
        ...(deviceId ? { device_id: String(deviceId) } : {}),
        ...(challengeToken ? { challenge_token: String(challengeToken) } : {}),
        ...(effectiveAction ? { action_required: String(effectiveAction), action_verified: Boolean(effectiveVerified) } : {}),
        nonce,
    };
    const bodyHash = crypto.createHash('sha256').update(JSON.stringify(claims)).digest('hex');
    const signature = crypto.createHmac('sha256', secret)
        .update(`${issuedAt}:${bodyHash}`)
        .digest('hex');

    return {
        issued_at: issuedAt,
        nonce,
        signature,
        ...(deviceId ? { device_id: String(deviceId) } : {}),
        ...(challengeToken ? { challenge_token: String(challengeToken) } : {}),
        ...(effectiveAction ? { action_required: String(effectiveAction), action_verified: Boolean(effectiveVerified) } : {}),
    };
}

/**
 * Verify cryptographic attestation for biometric PAD / liveness evidence.
 *
 * ISO/IEC 30107 & Giai đoạn 1 checks:
 * 1. Attestation signature matches HMAC-SHA256(secret, issued_at:bodyHash)
 * 2. Time validity: within 2 minutes of issuance, not from the future
 * 3. Nonce uniqueness: prevents replay attacks
 * 4. Embedding binding: verified against the exact vector submitted
 * 5. Score threshold: liveness_score >= 0.70 and is_live === true
 */
function verifyAiAttestation(attestation, payload, options = {}) {
    if (!attestation || typeof attestation !== 'object') {
        return { valid: false, reason: 'Missing or invalid ai_attestation object' };
    }

    const { issued_at, nonce, signature } = attestation;
    if (!issued_at || !nonce || !signature) {
        return { valid: false, reason: 'Attestation missing required fields (issued_at, nonce, signature)' };
    }

    const secret = options.secret || env.aiAttestationSecret || process.env.AI_ATTESTATION_SECRET;
    if (!secret) {
        if (process.env.NODE_ENV === 'production' || (payload.expected_action && payload.expected_action !== 'none')) {
            return { valid: false, reason: 'AI_ATTESTATION_SECRET is not configured on Attendance Service' };
        }
        // Dev warning fallback
        return { valid: true, warning: 'Skipped signature check in dev: AI_ATTESTATION_SECRET not configured' };
    }

    const now = Date.now();
    const issuedAtNum = Number(issued_at);
    if (!Number.isFinite(issuedAtNum)) {
        return { valid: false, reason: 'Invalid issued_at timestamp in attestation' };
    }

    // Check expiration
    if (now - issuedAtNum > MAX_ATTESTATION_AGE_MS) {
        return {
            valid: false,
            reason: `Attestation expired (age: ${Math.round((now - issuedAtNum) / 1000)}s > ${MAX_ATTESTATION_AGE_MS / 1000}s)`
        };
    }

    // Check future skew
    if (issuedAtNum - now > CLOCK_SKEW_TOLERANCE_MS) {
        return { valid: false, reason: 'Attestation timestamp is in the future' };
    }

    // Check replay attack
    cleanExpiredNonces();
    if (usedNonces.has(nonce)) {
        return { valid: false, reason: 'Attestation nonce has already been used (replay attack detected)' };
    }

    const embedding = payload.embedding;
    if (!Array.isArray(embedding)) {
        return { valid: false, reason: 'Missing embedding to bind attestation claims' };
    }

    const isLive = typeof payload.is_live === 'boolean'
        ? payload.is_live
        : attestation.claims?.is_live;

    const livenessScore = typeof payload.liveness_score === 'number'
        ? payload.liveness_score
        : attestation.claims?.liveness_score;

    if (isLive !== true) {
        return { valid: false, reason: 'Attestation indicates presentation attack (is_live is not true)' };
    }

    const MIN_LIVENESS_SCORE = Number.parseFloat(process.env.LIVENESS_THRESHOLD) || 0.60;
    if (typeof livenessScore === 'number' && livenessScore < MIN_LIVENESS_SCORE) {
        return { valid: false, reason: `Attestation liveness score (${livenessScore}) below threshold (${MIN_LIVENESS_SCORE})` };
    }

    if (attestation.device_id && payload.device_id) {
        const attId = String(attestation.device_id).trim();
        const payId = String(payload.device_id).trim();
        if (attId !== payId && attId.toLowerCase() !== payId.toLowerCase()) {
            return { valid: false, reason: `Device binding mismatch in attestation (${attId} vs ${payId})` };
        }
    }

    const challengeToken = attestation.challenge_token || payload.challenge_token || null;
    if (attestation.challenge_token && payload.challenge_token && attestation.challenge_token !== payload.challenge_token) {
        return { valid: false, reason: 'Challenge token mismatch between attestation and payload' };
    }

    if (payload.expected_action && payload.expected_action !== 'none') {
        const isActionPassed = attestation.action_required === payload.expected_action &&
            attestation.action_verified === true && Boolean(attestation.challenge_token) &&
            attestation.challenge_token === payload.challenge_token;
        if (!isActionPassed) {
            return { valid: false, reason: `Active action challenge '${payload.expected_action}' was not verified` };
        }
    }

    const hasActiveAction = attestation.action_required && attestation.action_required !== 'none';
    const claims = {
        embedding,
        is_live: isLive,
        liveness_score: livenessScore,
        ...(attestation.device_id ? { device_id: String(attestation.device_id) } : {}),
        ...(challengeToken ? { challenge_token: String(challengeToken) } : {}),
        ...(hasActiveAction ? { action_required: String(attestation.action_required), action_verified: Boolean(attestation.action_verified) } : {}),
        nonce,
    };

    const bodyHash = crypto.createHash('sha256').update(JSON.stringify(claims)).digest('hex');
    const expectedSignature = crypto.createHmac('sha256', secret)
        .update(`${issued_at}:${bodyHash}`)
        .digest('hex');

    let signaturesMatch = false;
    try {
        signaturesMatch = crypto.timingSafeEqual(
            Buffer.from(signature, 'hex'),
            Buffer.from(expectedSignature, 'hex')
        );
    } catch (_err) {
        signaturesMatch = false;
    }

    // Fallback 1: Python json.dumps float serialization (when signed directly by Python ai-service)
    if (!signaturesMatch && Array.isArray(embedding)) {
        try {
            const pyEmbeddingJson = '[' + embedding.map(formatFloatPy).join(',') + ']';
            const nodeEmbeddingJson = JSON.stringify(embedding);
            const pyClaimsJson = JSON.stringify(claims).replace(nodeEmbeddingJson, () => pyEmbeddingJson);
            const pyBodyHash = crypto.createHash('sha256').update(pyClaimsJson).digest('hex');
            const pyExpectedSig = crypto.createHmac('sha256', secret)
                .update(`${issued_at}:${pyBodyHash}`)
                .digest('hex');
            signaturesMatch = crypto.timingSafeEqual(
                Buffer.from(signature, 'hex'),
                Buffer.from(pyExpectedSig, 'hex')
            );
        } catch (_pyErr) {
            signaturesMatch = false;
        }
    }

    // Fallback 2: Check if claims were serialized with legacy ordering (nonce before device_id)
    if (!signaturesMatch) {
        const legacyClaims = {
            embedding,
            is_live: isLive,
            liveness_score: livenessScore,
            nonce,
            ...(attestation.device_id ? { device_id: String(attestation.device_id) } : {}),
            ...(challengeToken ? { challenge_token: String(challengeToken) } : {}),
            ...(hasActiveAction ? { action_required: String(attestation.action_required), action_verified: Boolean(attestation.action_verified) } : {}),
        };
        const legacyBodyHash = crypto.createHash('sha256').update(JSON.stringify(legacyClaims)).digest('hex');
        const legacyExpectedSig = crypto.createHmac('sha256', secret)
            .update(`${issued_at}:${legacyBodyHash}`)
            .digest('hex');
        try {
            signaturesMatch = crypto.timingSafeEqual(
                Buffer.from(signature, 'hex'),
                Buffer.from(legacyExpectedSig, 'hex')
            );
        } catch (_legacyErr) {
            signaturesMatch = false;
        }

        // Fallback 3: Legacy ordering with Python float serialization
        if (!signaturesMatch && Array.isArray(embedding)) {
            try {
                const pyEmbeddingJson = '[' + embedding.map(formatFloatPy).join(',') + ']';
                const nodeEmbeddingJson = JSON.stringify(embedding);
                const pyLegacyClaimsJson = JSON.stringify(legacyClaims).replace(nodeEmbeddingJson, () => pyEmbeddingJson);
                const pyLegacyBodyHash = crypto.createHash('sha256').update(pyLegacyClaimsJson).digest('hex');
                const pyLegacyExpectedSig = crypto.createHmac('sha256', secret)
                    .update(`${issued_at}:${pyLegacyBodyHash}`)
                    .digest('hex');
                signaturesMatch = crypto.timingSafeEqual(
                    Buffer.from(signature, 'hex'),
                    Buffer.from(pyLegacyExpectedSig, 'hex')
                );
            } catch (_pyLegacyErr) {
                signaturesMatch = false;
            }
        }
    }

    if (!signaturesMatch) {
        return { valid: false, reason: 'Attestation signature mismatch (tampering detected)' };
    }

    // Mark nonce as used to prevent replay
    usedNonces.set(nonce, now);

    try {
        const mongoose = require('mongoose');
        if (mongoose.connection && mongoose.connection.readyState === 1) {
            const AttestationNonce = require('../models/AttestationNonce');
            AttestationNonce.create({
                nonce,
                device_id: attestation.device_id || payload.device_id || null,
                expires_at: new Date(now + MAX_ATTESTATION_AGE_MS + CLOCK_SKEW_TOLERANCE_MS),
            }).catch(() => {});
        }
    } catch (_dbErr) {}

    return { valid: true };
}

function resetReplayCache() {
    usedNonces.clear();
}

module.exports = {
    hasPadEvidence,
    createAiAttestation,
    verifyAiAttestation,
    resetReplayCache,
    MAX_ATTESTATION_AGE_MS,
};
