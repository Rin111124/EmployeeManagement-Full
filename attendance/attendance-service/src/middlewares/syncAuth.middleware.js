const crypto = require('crypto');

function secretsMatch(incomingSecret, expectedSecret) {
    const incoming = Buffer.from(String(incomingSecret || ''));
    const expected = Buffer.from(String(expectedSecret || ''));
    return incoming.length === expected.length && crypto.timingSafeEqual(incoming, expected);
}

function verifySyncSecret(req, res, next) {
    const expectedSecret = process.env.SYNC_SECRET;

    if (!expectedSecret) {
        return res.status(503).json({
            success: false,
            message: 'SYNC_SECRET is not configured',
        });
    }

    const incomingSecret = req.headers['x-sync-secret'];
    if (!incomingSecret || !secretsMatch(incomingSecret, expectedSecret)) {
        return res.status(401).json({
            success: false,
            message: 'Invalid sync secret',
        });
    }

    return next();
}

const AttestationNonce = require('../models/AttestationNonce');

async function verifyDirectorySync(req, res, next) {
    const secret = process.env.SYNC_SECRET;
    const timestamp = req.get('x-sync-timestamp');
    const signature = req.get('x-sync-signature');
    if (!secret) return res.sendStatus(503);
    if (!/^\d{13}$/.test(timestamp) || Math.abs(Date.now() - Number(timestamp)) > 60_000 ||
        !/^[a-f0-9]{64}$/.test(signature) || !req.directoryBodyHash) return res.sendStatus(401);
    const expected = crypto.createHmac('sha256', secret)
        .update(`${timestamp}:${req.directoryBodyHash}`).digest('hex');
    if (!secretsMatch(signature, expected)) return res.sendStatus(401);
    try {
        await AttestationNonce.create({
            nonce: 'directory:' + signature, expires_at: new Date(Date.now() + 180_000),
        });
    } catch (error) {
        if (error.code === 11000) return res.sendStatus(409);
        return next(error);
    }
    return next();
}

module.exports = {
    verifyDirectorySync,
    verifySyncSecret,
};
