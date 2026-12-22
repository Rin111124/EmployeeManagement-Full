const { rateLimit, ipKeyGenerator } = require('express-rate-limit');
const env = require('../config/env');
const { verifiedAccessToken } = require('./auth.middleware');

/**
 * Rate limiter cho login endpoint — dùng IP vì user chưa authenticated.
 * Nghiêm ngặt hơn để chống brute-force.
 */
const loginLimiter = rateLimit({
    windowMs: env.loginRateLimitWindowMs,
    limit: env.loginRateLimitMax,
    standardHeaders: true,
    legacyHeaders: false,
    message: {
        success: false,
        message: 'Too many login attempts. Please try again later.',
    },
});

const attendanceSyncLimiter = rateLimit({
    windowMs: 60_000,
    limit: env.syncRateLimitMax,
    standardHeaders: true,
    legacyHeaders: false,
    message: { success: false, message: 'Attendance sync rate limit exceeded. Retry later.' },
});

// The global middleware runs before route-level authentication. Never use a
// decoded but unverified JWT, an employee ID in the body or a device header.
const apiLimiter = rateLimit({
    windowMs: 60 * 1000,     // 1 phút
    limit: 300,               // 300 requests/phút/user
    standardHeaders: true,
    legacyHeaders: false,
    keyGenerator: (req) => {
        try {
            const subject = verifiedAccessToken(req)?.payload.sub;
            if (typeof subject === 'string' && subject) return 'account:' + subject;
        } catch (error) {
            if (error.statusCode !== 401) throw error;
            // Invalid credentials share the anonymous quota. The route handles the 401.
        }
        return ipKeyGenerator(req.ip);
    },
    skip: (req) => req.method === 'OPTIONS',
    message: {
        success: false,
        message: 'Too many requests. Please slow down.',
    },
});

/**
 * Rate limiter cho các endpoint đăng ký và claim token thiết bị.
 * Giới hạn theo IP và định danh thiết bị để chống brute-force và challenge enumeration.
 */
const deviceEnrollmentLimiter = rateLimit({
    windowMs: 15 * 60 * 1000, // 15 phút
    limit: 20,                // 20 requests / 15 phút per device / IP
    standardHeaders: true,
    legacyHeaders: false,
    keyGenerator: (req) => `${ipKeyGenerator(req.ip)}_${req.body?.device_id || req.body?.device_name || 'anon'}`,
    skip: (req) => req.method === 'OPTIONS' || (process.env.NODE_ENV === 'test' && !req.headers['x-test-rate-limit']),
    message: {
        success: false,
        message: 'Too many device enrollment attempts. Please try again later.',
    },
});

/**
 * Rate limiter cho đăng nhập theo tài khoản (username)
 * Ngăn chặn brute-force phân tán (nhiều IP đánh vào 1 tài khoản).
 */
const loginAccountLimiter = rateLimit({
    windowMs: env.loginRateLimitWindowMs,
    limit: env.loginRateLimitMax,
    standardHeaders: true,
    legacyHeaders: false,
    keyGenerator: (req) => {
        const username = typeof req.body?.username === 'string' ? req.body.username.trim().toLowerCase() : '';
        return username ? `account_${username}` : ipKeyGenerator(req.ip);
    },
    skip: (req) => req.method === 'OPTIONS' || (process.env.NODE_ENV === 'test' && !req.headers['x-test-rate-limit']),
    message: {
        success: false,
        message: 'Too many login attempts for this account. Please try again later.',
    },
});

/**
 * Rate limiter cho tác vụ đồng bộ nhóm chat phòng ban nặng
 * Ngăn ngừa DoS và lặp tác vụ tổ chức.
 */
const chatSyncLimiter = rateLimit({
    windowMs: 15 * 60 * 1000, // 15 phút
    limit: 5,                 // 5 lần / 15 phút per user
    standardHeaders: true,
    legacyHeaders: false,
    keyGenerator: (req) => req.user?._id?.toString() || ipKeyGenerator(req.ip),
    skip: (req) => req.method === 'OPTIONS' || (process.env.NODE_ENV === 'test' && !req.headers['x-test-rate-limit']),
    message: {
        success: false,
        message: 'Quá nhiều yêu cầu đồng bộ nhóm chat tổ chức. Vui lòng thử lại sau.',
    },
});

/**
 * Rate limiter riêng cho /chatbot/ask theo người dùng đã xác thực.
 * Ngăn chặn DoS tải nặng lên database và mô hình LLM.
 */
const chatbotLimiter = rateLimit({
    windowMs: env.chatbotRateLimitWindowMs || 60 * 1000,
    limit: env.chatbotRateLimitMax || 30,
    standardHeaders: true,
    legacyHeaders: false,
    keyGenerator: (req) => req.user?._id?.toString() || ipKeyGenerator(req.ip),
    skip: (req) => req.method === 'OPTIONS' || (process.env.NODE_ENV === 'test' && !req.headers['x-test-rate-limit']),
    message: {
        success: false,
        message: 'Bạn đã gửi quá nhiều yêu cầu đến chatbot trong thời gian ngắn. Vui lòng đợi trong giây lát rồi thử lại.',
    },
});

module.exports = {
    loginLimiter,
    loginAccountLimiter,
    apiLimiter,
    attendanceSyncLimiter,
    deviceEnrollmentLimiter,
    chatSyncLimiter,
    chatbotLimiter,
};
