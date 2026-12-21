process.env.NODE_ENV = 'test';
process.env.JWT_SECRET = 'test-secret';
process.env.JWT_EXPIRES_IN = '1h';
process.env.CORS_ORIGIN = '*';
process.env.SYNC_SECRET = 'test-sync-secret-at-least-32-chars';
process.env.REQUIRE_SYNC_SIGNATURE = 'true';
process.env.SYNC_RATE_LIMIT_MAX = '2';
process.env.TRUST_PROXY = 'loopback';
process.env.ATTENDANCE_SERVICE_URL = 'http://attendance.test/api';
process.env.BACKUP_ENCRYPTION_KEY = 'b'.repeat(64);

const test = require('node:test');
const assert = require('node:assert/strict');
const request = require('supertest');
const app = require('../app');
const jwt = require('jsonwebtoken');
const env = require('../config/env');

test('Sync has an independent IP quota, still requires a signature and returns Retry-After', async () => {
    const ip = '192.0.2.50';
    const sync = () => request(app).post('/api/v1/attendance/sync-from-device')
        .set('X-Forwarded-For', ip);
    await sync().send({}).expect(400);
    await sync().set('x-sync-timestamp', String(Date.now())).set('x-sync-signature', '0'.repeat(64))
        .send({}).expect(401);
    const limited = await sync().send({ device_id: 'other' }).expect(429);
    assert.ok(Number(limited.headers['retry-after']) > 0);
    assert.equal(limited.headers['ratelimit-limit'], '2');
    await request(app).get('/api/v1/ping').set('X-Forwarded-For', ip)
        .expect('RateLimit-Remaining', '299').expect(200);
    await request(app).get('/api/v1/attendance/history').set('X-Forwarded-For', ip)
        .expect('RateLimit-Remaining', '298').expect(401);
});

test('API quotas use verified access subjects and group invalid credentials by IP', async () => {
    const ip = '192.0.2.51';
    const ping = () => request(app).get('/api/v1/ping').set('X-Forwarded-For', ip);
    const sign = (sub, type = 'access', key = env.jwtSecret) => jwt.sign({ sub, type }, key, { expiresIn: '1h' });
    const token = sign('A');
    await ping().set('Authorization', 'Bearer ' + token).expect('RateLimit-Remaining', '299');
    await ping().set('Cookie', 'accessToken=' + token).expect('RateLimit-Remaining', '298');
    await ping().set('Authorization', 'Bearer ' + sign('B')).expect('RateLimit-Remaining', '299');
    await ping().expect('RateLimit-Remaining', '299');
    await ping().set('Authorization', 'Bearer ' + sign('A', 'refresh')).expect('RateLimit-Remaining', '298');
    await ping().set('Authorization', 'Bearer ' + sign('A', 'access', 'wrong-key')).expect('RateLimit-Remaining', '297');
    await ping().set('Authorization', 'Bearer ' + token).expect('RateLimit-Remaining', '297');
});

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

