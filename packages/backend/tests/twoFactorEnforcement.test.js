process.env.NODE_ENV = 'test';
process.env.JWT_SECRET = 'test-secret';
process.env.JWT_EXPIRES_IN = '1h';
process.env.CORS_ORIGIN = '*';
process.env.SYNC_SECRET = 'test-sync-secret-at-least-32-chars';
process.env.ATTENDANCE_SERVICE_URL = 'http://attendance.test/api';
process.env.BACKUP_ENCRYPTION_KEY = 'b'.repeat(64);

const test = require('node:test');
const assert = require('node:assert/strict');
const mongoose = require('mongoose');
const bcrypt = require('bcryptjs');
const jwt = require('jsonwebtoken');
const request = require('supertest');
const { MongoMemoryServer } = require('mongodb-memory-server');

const app = require('../app');
const env = require('../config/env');
const { User, Employee } = require('../models');

let mongoServer;
let adminNo2FA, adminNo2FAToken;
let adminWith2FA, adminWith2FAToken;

function makeToken(user) {
    return jwt.sign(
        {
            sub: user._id.toString(),
            username: user.username,
            roles: user.roles,
            type: 'access',
        },
        env.jwtSecret,
        { expiresIn: '1h' }
    );
}

test.before(async () => {
    mongoServer = await MongoMemoryServer.create();
    await mongoose.connect(mongoServer.getUri());

    const pwHash = await bcrypt.hash('password123', 10);

    const emp1 = await Employee.create({
        employee_code: 'ADM001',
        full_name: 'Admin Without 2FA',
        date_of_birth: new Date('1990-01-01'),
        hire_date: new Date('2020-01-01'),
        gender: 'Male',
        department: 'BOD',
        position: 'Admin',
        status: 'Active',
    });

    adminNo2FA = await User.create({
        username: 'admin_no_2fa',
        password_hash: pwHash,
        employee_id: emp1._id,
        roles: ['Admin'],
        is_active: true,
        two_factor_enabled: false,
    });
    adminNo2FAToken = makeToken(adminNo2FA);

    const emp2 = await Employee.create({
        employee_code: 'ADM002',
        full_name: 'Admin With 2FA',
        date_of_birth: new Date('1990-01-01'),
        hire_date: new Date('2020-01-01'),
        gender: 'Female',
        department: 'BOD',
        position: 'Admin',
        status: 'Active',
    });

    adminWith2FA = await User.create({
        username: 'admin_with_2fa',
        password_hash: pwHash,
        employee_id: emp2._id,
        roles: ['Admin'],
        is_active: true,
        two_factor_enabled: true,
    });
    adminWith2FAToken = makeToken(adminWith2FA);
});

test.after(async () => {
    await mongoose.disconnect();
    if (mongoServer) await mongoServer.stop();
});

test('2FA Policy Enforcement: Privileged operations blocked when 2FA is not enabled', async () => {
    process.env.ENFORCE_2FA_PRIVILEGED = 'true';

    try {
        // 1. Admin without 2FA can access /auth/me (to see status & setup 2FA)
        const meRes = await request(app)
            .get('/api/v1/auth/me')
            .set('Authorization', `Bearer ${adminNo2FAToken}`);

        assert.equal(meRes.status, 200);
        assert.equal(meRes.body.data.two_factor_enabled, false);

        // 2. Admin without 2FA is BLOCKED on privileged routes (e.g. /devices)
        const privRes = await request(app)
            .get('/api/v1/devices')
            .set('Authorization', `Bearer ${adminNo2FAToken}`);

        assert.equal(privRes.status, 403);
        assert.ok(privRes.body.message.includes('Two-factor authentication (2FA) is strictly required'));

        // 3. Admin WITH 2FA is ALLOWED on privileged routes
        const privAllowedRes = await request(app)
            .get('/api/v1/devices')
            .set('Authorization', `Bearer ${adminWith2FAToken}`);

        assert.equal(privAllowedRes.status, 200);
    } finally {
        delete process.env.ENFORCE_2FA_PRIVILEGED;
    }
});

