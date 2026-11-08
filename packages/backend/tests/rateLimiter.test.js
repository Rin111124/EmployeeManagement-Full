process.env.NODE_ENV = 'test';
process.env.JWT_SECRET = 'test-secret';
process.env.JWT_EXPIRES_IN = '1h';
process.env.CORS_ORIGIN = '*';
process.env.SYNC_SECRET = 'test-sync-secret-at-least-32-chars';
process.env.ATTENDANCE_SERVICE_URL = 'http://attendance.test/api';
process.env.BACKUP_ENCRYPTION_KEY = 'b'.repeat(64);

const test = require('node:test');
const assert = require('node:assert/strict');
const request = require('supertest');
const app = require('../app');

test('Rate Limiter & Proxy Security: Express trust proxy configuration', () => {
    const trustProxySetting = app.get('trust proxy');
    assert.ok(trustProxySetting, 'trust proxy must be configured');
    if (typeof trustProxySetting === 'string') {
        assert.ok(
            trustProxySetting.includes('loopback'),
            'trust proxy should include loopback or configured subnets'
        );
    } else {
        assert.ok(typeof trustProxySetting === 'function' || trustProxySetting === true || trustProxySetting === 'loopback');
    }
});

test('Rate Limiter & Proxy Security: login endpoint responds and handles rate limiter middleware chain', async () => {
    // Missing credentials return 400 Bad Request, passing through the rate limiters
    const res = await request(app)
        .post('/api/v1/auth/login')
        .send({});

    assert.equal(res.status, 400);
    assert.equal(res.body.success, false);
});

