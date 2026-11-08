const express = require('express');
const rateLimit = require('express-rate-limit');
const router = express.Router();
const { recognize, checkIn, checkOut, createChallenge } = require('../controllers/attendance.controller');
const { authenticateDevice } = require('../middlewares/deviceAuth.middleware');

router.use(authenticateDevice);

// Rate limiter for challenge requests (60 attempts per minute per device/IP)
const challengeLimiter = rateLimit({
    windowMs: 60 * 1000,
    max: 60,
    message: {
        success: false,
        code: 'RATE_LIMIT_EXCEEDED',
        message: 'Too many challenge requests, please try again later',
    },
    standardHeaders: true,
    legacyHeaders: false,
});

// Rate limiter for recognition requests (30 attempts per minute per device/IP)
const recognizeLimiter = rateLimit({
    windowMs: 60 * 1000,
    max: 30,
    message: {
        success: false,
        code: 'RATE_LIMIT_EXCEEDED',
        message: 'Too many recognition requests, please try again later',
    },
    standardHeaders: true,
    legacyHeaders: false,
});

const challengeRateLimiterMiddleware =
    process.env.NODE_ENV === 'test'
        ? (req, res, next) => {
            if (req.get('x-enable-rate-limit')) {
                return challengeLimiter(req, res, next);
            }
            return next();
        }
        : challengeLimiter;

const recognizeRateLimiterMiddleware =
    process.env.NODE_ENV === 'test'
        ? (req, res, next) => {
            if (req.get('x-enable-rate-limit')) {
                return recognizeLimiter(req, res, next);
            }
            return next();
        }
        : recognizeLimiter;

router.post('/challenge', challengeRateLimiterMiddleware, createChallenge);
router.post('/recognize', recognizeRateLimiterMiddleware, recognize);
router.post('/check-in', checkIn);
router.post('/check-out/:id', checkOut);
router.post('/check-out', checkOut);

module.exports = router;
