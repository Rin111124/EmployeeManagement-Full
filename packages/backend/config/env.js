require('dotenv').config();

const requiredInProduction = [
    'MONGODB_URI',
    'JWT_ACCESS_SECRET',
    'JWT_REFRESH_SECRET',
    'CORS_ORIGIN',
    'SYNC_SECRET',
    'AI_ATTESTATION_SECRET',
    'ATTENDANCE_SERVICE_URL',
    'AI_SERVICE_URL',
    'AI_API_KEY',
];

if (process.env.NODE_ENV === 'production') {
    const missing = requiredInProduction.filter((key) => !process.env[key]);

    if (missing.length > 0) {
        throw new Error(`Missing required environment variables: ${missing.join(', ')}`);
    }

    if (process.env.CORS_ORIGIN === '*') {
        throw new Error('CORS_ORIGIN must not be "*" in production');
    }

    if (process.env.COOKIE_SECURE !== 'true') {
        throw new Error('COOKIE_SECURE must be true in production');
    }

    if (process.env.REQUIRE_SYNC_SIGNATURE !== 'true') {
        throw new Error('REQUIRE_SYNC_SIGNATURE must be true in production');
    }

    if ((process.env.JWT_ACCESS_SECRET || '').length < 32) {
        throw new Error('JWT_ACCESS_SECRET must be at least 32 characters in production');
    }

    if ((process.env.JWT_REFRESH_SECRET || '').length < 32) {
        throw new Error('JWT_REFRESH_SECRET must be at least 32 characters in production');
    }
    if ((process.env.SYNC_SECRET || '').length < 32) {
        throw new Error('SYNC_SECRET must be at least 32 characters in production');
    }
    const appKeyVersion = process.env.APP_ENCRYPTION_KEY_VERSION || 'v1';
    if (!/^v[1-9]\d*$/.test(appKeyVersion)) {
        throw new Error('APP_ENCRYPTION_KEY_VERSION must use the format v1, v2, ...');
    }
    const currentAppKey = process.env[`APP_ENCRYPTION_KEY_${appKeyVersion.toUpperCase()}`] || process.env.APP_ENCRYPTION_KEY;
    if ((currentAppKey || '').length < 32) {
        throw new Error('The current APP_ENCRYPTION_KEY must be at least 32 characters in production');
    }
    if ((currentAppKey || '').includes('dev-only-fallback') || (currentAppKey || '').includes('fallback-encryption-key')) {
        throw new Error('APP_ENCRYPTION_KEY must not use development fallback values in production');
    }
    if ((process.env.AI_ATTESTATION_SECRET || '').length < 32) {
        throw new Error('AI_ATTESTATION_SECRET must be at least 32 characters in production');
    }

    if (process.env.JWT_ACCESS_SECRET === process.env.JWT_REFRESH_SECRET) {
        throw new Error('JWT_ACCESS_SECRET and JWT_REFRESH_SECRET must be different in production');
    }
}

const syncRateLimitMax = Number(process.env.SYNC_RATE_LIMIT_MAX || 1200);
if (!Number.isSafeInteger(syncRateLimitMax) || syncRateLimitMax < 1) {
    throw new Error('SYNC_RATE_LIMIT_MAX must be a positive integer');
}

const env = {
    port: process.env.PORT || 5000,
    nodeEnv: process.env.NODE_ENV || 'development',
    mongoUri: process.env.MONGODB_URI || 'mongodb://127.0.0.1:27017/employee_management',
    jwtSecret: process.env.JWT_ACCESS_SECRET || process.env.JWT_SECRET || 'development-secret-change-me',
    jwtRefreshSecret: process.env.JWT_REFRESH_SECRET || process.env.JWT_SECRET || 'development-refresh-secret-change-me',
    jwtExpiresIn: process.env.JWT_ACCESS_EXPIRES_IN || process.env.JWT_EXPIRES_IN || '15m',
    jwtRefreshExpiresIn: process.env.JWT_REFRESH_EXPIRES_IN || '7d',
    corsOrigin: process.env.CORS_ORIGIN || '*',
    cookieSecure: process.env.COOKIE_SECURE === 'true',
    cookieSameSite: process.env.COOKIE_SAME_SITE || 'lax',
    loginRateLimitWindowMs: Number(process.env.LOGIN_RATE_LIMIT_WINDOW_MS || 15 * 60 * 1000),
    loginRateLimitMax: Number(process.env.LOGIN_RATE_LIMIT_MAX || 20),
    syncRateLimitMax,
    jsonBodyLimit: process.env.JSON_BODY_LIMIT || '2mb',
    syncSecret: process.env.SYNC_SECRET || null,
    attendanceServiceUrl: process.env.ATTENDANCE_SERVICE_URL || 'http://localhost:5001/api',
    aiServiceUrl: process.env.AI_SERVICE_URL || 'http://localhost:8000',
    aiApiKey: process.env.AI_API_KEY || '',
    aiAttestationSecret: process.env.AI_ATTESTATION_SECRET || '',
    chatbotProvider: process.env.CHATBOT_PROVIDER || 'ollama',
    chatbotRateLimitWindowMs: Number(process.env.CHATBOT_RATE_LIMIT_WINDOW_MS || 60 * 1000),
    chatbotRateLimitMax: Number(process.env.CHATBOT_RATE_LIMIT_MAX || 30),
    ollamaHost: process.env.OLLAMA_HOST || 'http://localhost:11434',
    ollamaModel: process.env.OLLAMA_MODEL || 'qwen2.5:3b',
    ollamaPreload: !/^(false|0|off)$/i.test(process.env.OLLAMA_PRELOAD?.trim() || ''),
    ollamaNumGpu: process.env.OLLAMA_NUM_GPU !== undefined ? parseInt(process.env.OLLAMA_NUM_GPU, 10) : 0,
    ollamaTimeoutMs: parseInt(process.env.OLLAMA_TIMEOUT_MS || '30000', 10),
    redisUrl: process.env.REDIS_URL || 'redis://localhost:6379',
    sentryDsn: process.env.SENTRY_DSN || '',
};

module.exports = env;
