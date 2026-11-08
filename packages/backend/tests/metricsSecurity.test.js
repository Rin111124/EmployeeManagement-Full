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

test('Metrics Security: Dev mode allows metrics collection', async () => {
    const res = await request(app).get('/metrics');
    assert.equal(res.status, 200);
});

test('Metrics Security: Production mode blocks unauthenticated access and allows valid token', async () => {
    const originalEnv = process.env.NODE_ENV;
    process.env.NODE_ENV = 'production';
    process.env.METRICS_SCRAPE_TOKEN = 'secret-scrape-token-12345';

    try {
        // 1. Unauthenticated request in production is blocked
        const unauthRes = await request(app).get('/metrics');
        assert.equal(unauthRes.status, 403);
        assert.equal(unauthRes.body.success, false);

        // 2. Request with invalid token is blocked
        const badTokenRes = await request(app)
            .get('/metrics')
            .set('Authorization', 'Bearer wrong-token');
        assert.equal(badTokenRes.status, 403);

        // 3. Request with valid token is allowed
        const validRes = await request(app)
            .get('/metrics')
            .set('Authorization', 'Bearer secret-scrape-token-12345');
        assert.equal(validRes.status, 200);
    } finally {
        process.env.NODE_ENV = originalEnv;
        delete process.env.METRICS_SCRAPE_TOKEN;
    }
});

