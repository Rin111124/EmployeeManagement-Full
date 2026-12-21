// Standalone process. Neither the HTTP client nor restore accepts an external target.
import assert from 'node:assert/strict';
import { createHash, createHmac, randomBytes, randomUUID } from 'node:crypto';
import { once } from 'node:events';
import { mkdtemp, rm, stat } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { parseArgs } from 'node:util';
import { performBackup } from '../backup/backup-encrypted-mongo.mjs';
import { performRestore } from '../backup/restore-encrypted-mongo.mjs';

const hr = createRequire(new URL('../../packages/backend/package.json', import.meta.url));
const mongoose = hr('mongoose');
const { MongoMemoryServer } = hr('mongodb-memory-server');
const { values } = parseArgs({ options: {
    smoke: { type: 'boolean' }, 'shared-ip': { type: 'boolean' }, 'p95-ms': { type: 'string' },
} });
const staff = values.smoke ? 25 : 500;
const concurrency = values.smoke ? 5 : 20;
const p95Limit = Number(values['p95-ms'] ?? 2000);
assert.ok(Number.isFinite(p95Limit) && p95Limit > 0, 'Invalid p95 limit');
const secret = () => randomBytes(32).toString('hex');
const elapsed = start => Math.round(performance.now() - start);
const report = { staff, concurrency, sharedIp: !!values['shared-ip'], p95Limit, phases: {} };

async function seed() {
    const { Employee, User, Attendance } = hr('./models');
    await Promise.all(Object.values(mongoose.models).map(model => model.init()));
    const people = await Employee.insertMany(Array.from({ length: staff }, (_, i) => ({
        employee_code: 'DR' + String(i).padStart(5, '0'), full_name: 'Drill Employee ' + i,
        gender: 'Female', hire_date: new Date('2024-01-01'), date_of_birth: new Date('1990-04-07'),
    })));
    const users = await User.insertMany(people.map(({ _id }, i) => ({
        employee_id: _id, username: 'drill' + i, password_hash: secret(), roles: ['Employee'],
    })));
    const clients = users.map((user, i) => ({
        token: hr('jsonwebtoken').sign({ sub: String(user._id), type: 'access' },
            process.env.JWT_ACCESS_SECRET, { expiresIn: '1h' }),
        event: {
            event_id: randomUUID(), employee_id: String(user.employee_id), method: 'face',
            device_id: (i % concurrency + 1).toString(16).padStart(24, '0'),
            check_in: '2025-01-16T01:00:00.000Z', check_out: '2025-01-16T10:00:00.000Z',
        },
    }));
    // A distinct history length for adjacent accounts also checks the Agent's scope.
    await Attendance.insertMany(clients.flatMap((client, i) => {
        client.days = 6 + i % 10;
        return Array.from({ length: client.days - 1 }, (_, day) => ({
            employee_id: client.event.employee_id, work_date: new Date(Date.UTC(2025, 0, day + 1)),
            check_in: new Date(Date.UTC(2025, 0, day + 1, 1)), check_out: new Date(Date.UTC(2025, 0, day + 1, 10)),
            status: 'CheckedOut', review_status: 'verified', worked_hours: 8,
        }));
    }));
    return clients;
}

async function request(base, phase, client, lane) {
    const { token, event, days } = client;
    const headers = { 'content-type': 'application/json', 'x-test-rate-limit': '1' };
    // Simulate distinct clients behind the local trusted proxy, or one shared NAT.
    if (!report.sharedIp) headers['x-forwarded-for'] = '192.0.2.' + (lane + 1);
    let path, body;
    if (phase === 'sync' || phase === 'retry') {
        path = '/attendance/sync-from-device';
        body = JSON.stringify(event);
        const timestamp = String(Date.now());
        const digest = createHash('sha256').update(body).digest('hex');
        headers['x-sync-timestamp'] = timestamp;
        headers['x-sync-signature'] = createHmac('sha256', process.env.SYNC_SECRET)
            .update(timestamp + ':' + digest).digest('hex');
    } else {
        headers.authorization = 'Bearer ' + token;
        if (phase === 'history') {
            path = '/attendance/history?from=2025-01-01&to=2025-01-31&limit=30&employee_id=' + event.employee_id;
        } else {
            path = '/chatbot/ask';
            body = JSON.stringify({ question: 'So sánh công của tôi tháng 1/2025 với tháng 12/2024' });
        }
    }
    const res = await fetch(base + path, {
        method: body ? 'POST' : 'GET', body, headers, redirect: 'error', signal: AbortSignal.timeout(10000),
    });
    const json = await res.json();
    if (res.status !== 200) throw new Error('HTTP ' + res.status);
    const data = json.data;
    if (phase === 'history') {
        assert.equal(data.items.length, days);
        assert.ok(data.items.every(row => row.employee_id._id === event.employee_id));
        assert.equal(data.items[0].check_out, event.check_out);
    } else if (phase === 'agent') {
        assert.equal(data.intent, 'personal_report');
        assert.equal(data.data.comparison.deltas.my_attendance.days, days);
    } else {
        assert.equal(json.success, true);
        assert.equal(!!json.idempotent, phase === 'retry');
        assert.equal(data.status, 'CheckedOut');
        assert.equal(data.employee_id, event.employee_id);
    }
}

async function measure(base, clients, phase) {
    const times = [], failures = {};
    const start = performance.now();
    await Promise.all(Array.from({ length: concurrency }, async (_, lane) => {
        for (let i = lane; i < staff; i += concurrency) {
            const sent = performance.now();
            try {
                await request(base, phase, clients[i], lane);
                times.push(performance.now() - sent);
            } catch (error) {
                const reason = error.message.slice(0, 160);
                failures[reason] = (failures[reason] || 0) + 1;
            }
        }
    }));
    const duration = performance.now() - start;
    times.sort((a, b) => a - b);
    const percentile = n => times.length ? Math.ceil(times[Math.ceil(n * times.length / 100) - 1]) : null;
    const result = report.phases[phase] = {
        success: times.length, errors: staff - times.length, failures,
        successPerSec: Math.round(1000 * times.length / duration),
        p50: percentile(50), p95: percentile(95), p99: percentile(99),
    };
    console.log(phase, result);
    assert.equal(result.errors, 0, 'Request or content errors in ' + phase);
}

// Compare binary BSON (including dates, numeric types and IDs) and ordered compound index keys.
async function snapshot(db) {
    const result = {};
    for (const { name } of await db.listCollections().toArray()) {
        if (name.startsWith('system.')) continue;
        const collection = db.collection(name);
        const hash = createHash('sha256');
        let documents = 0;
        for await (const bytes of collection.find({}, { raw: true }).sort({ _id: 1 })) {
            hash.update(bytes);
            documents++;
        }
        const indexes = (await collection.indexes()).map(({ key, ...options }) =>
            ({ ...options, key: Object.entries(key) })).sort((a, b) => a.name.localeCompare(b.name));
        result[name] = { documents, digest: hash.digest('hex'), indexes };
    }
    return result;
}

async function listen() {
    const server = hr('./app').listen(0, '127.0.0.1');
    await once(server, 'listening');
    return server;
}

const url = server => 'http://127.0.0.1:' + server.address().port + '/api/v1';
const close = server => new Promise(resolve => server.close(resolve));
// Freeze TTL cleanup during the byte-for-byte comparison of short-lived replay markers.
const database = () => MongoMemoryServer.create({ instance: {
    ip: '127.0.0.1', args: ['--setParameter', 'ttlMonitorEnabled=false'],
} });

async function drill() {
    const folder = await mkdtemp(join(tmpdir(), 'hrms-drill-'));
    let mongo, server;
    try {
        mongo = await database();
        const source = mongo.getUri('hrms_source');
        Object.assign(process.env, {
            NODE_ENV: 'test', MONGODB_URI: source, TRUST_PROXY: 'loopback', NO_PROXY: '127.0.0.1,localhost',
            JWT_ACCESS_SECRET: secret(), JWT_REFRESH_SECRET: secret(), APP_ENCRYPTION_KEY: secret(),
            BACKUP_ENCRYPTION_KEY: secret(), BACKUP_OUT_DIR: folder, CHATBOT_PROVIDER: 'offline',
            SYNC_SECRET: secret(), REQUIRE_SYNC_SIGNATURE: 'true', SENTRY_DSN: '',
            REDIS_URL: 'redis://127.0.0.1:1', AI_SERVICE_URL: 'http://127.0.0.1:1',
            ATTENDANCE_SERVICE_URL: 'http://127.0.0.1:1/api',
        });
        await mongoose.connect(source);
        server = await listen();
        const clients = await seed();
        for (const phase of ['sync', 'retry', 'history', 'agent']) await measure(url(server), clients, phase);
        await close(server);
        const { Attendance, InboxEvent } = hr('./models');
        const days = clients.reduce((sum, c) => sum + c.days, 0);
        assert.equal(await Attendance.countDocuments(), days);
        assert.equal(await InboxEvent.countDocuments(), staff);
        const expected = await snapshot(mongoose.connection.db);
        await mongoose.disconnect();
        // From this point only the restore utility may create missing collections or indexes.
        mongoose.set('autoIndex', false);
        mongoose.set('autoCreate', false);
        const backupStart = performance.now();
        const { archivePath } = await performBackup(source);
        report.backupMs = elapsed(backupStart);
        report.bytes = (await stat(archivePath)).size;

        // Simulate one acknowledged event after the backup cut. Keep its payload as
        // an independent sender would. The archive alone cannot recover that event.
        const late = { event: { ...clients[0].event, event_id: randomUUID(),
            check_in: '2025-01-17T01:00:00.000Z', check_out: '2025-01-17T10:00:00.000Z' } };
        await mongoose.connect(source);
        server = await listen();
        await request(url(server), 'sync', late, 0);
        assert.ok(await InboxEvent.exists({ event_id: late.event.event_id }));
        await close(server);
        await mongoose.disconnect();
        report.backupAgeAtStopMs = elapsed(backupStart);
        await mongo.stop();
        mongo = null;

        const start = performance.now();
        mongo = await database();
        const target = mongo.getUri('hrms_recovered');
        process.env.MONGODB_URI = target;
        const restoreStart = performance.now();
        await performRestore(archivePath, target);
        report.restoreMs = elapsed(restoreStart);
        await mongoose.connect(target);
        const actual = await snapshot(mongoose.connection.db);
        assert.deepEqual(Object.keys(actual).sort(), Object.keys(expected).sort());
        for (const name of Object.keys(expected)) assert.deepEqual(actual[name], expected[name], name);
        report.collections = Object.keys(actual).length;
        report.documents = Object.values(actual).reduce((sum, c) => sum + c.documents, 0);
        report.indexes = Object.values(actual).reduce((sum, c) => sum + c.indexes.length, 0);
        assert.equal(await InboxEvent.exists({ event_id: late.event.event_id }), null);
        server = await listen();
        for (const phase of ['retry', 'history', 'agent']) await request(url(server), phase, clients[0], 0);
        assert.equal(await InboxEvent.countDocuments(), staff);
        assert.equal(await Attendance.countDocuments(), days);
        await request(url(server), 'sync', late, 0);
        await request(url(server), 'retry', late, 0);
        assert.equal(await InboxEvent.countDocuments(), staff + 1);
        assert.equal(await Attendance.countDocuments(), days + 1);
        await request(url(server), 'history', { ...clients[0], event: late.event, days: clients[0].days + 1 }, 0);
        report.postBackupEventsReplayed = 1;
        report.recoveryWithChecksMs = elapsed(start);
        assert.ok(report.backupAgeAtStopMs <= 15 * 60 * 1000, 'Test backup older than 15 minutes');
        assert.ok(report.recoveryWithChecksMs <= 4 * 60 * 60 * 1000, 'Recovery exceeded four hours');
        for (const [name, stats] of Object.entries(report.phases)) {
            assert.ok(stats.p95 <= p95Limit, name + ' exceeded p95 limit');
        }
        report.passed = true;
    } finally {
        if (server?.listening) await close(server);
        await mongoose.disconnect();
        await mongo?.stop();
        await rm(folder, { recursive: true, force: true });
    }
}

try {
    await drill();
} catch (error) {
    report.passed = false;
    console.error(error);
    process.exitCode = 1;
} finally {
    console.log('[HRMS-DRILL]', JSON.stringify(report));
}
