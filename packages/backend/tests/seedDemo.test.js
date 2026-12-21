process.env.NODE_ENV = 'test';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const bcrypt = require('bcryptjs');
const mongoose = require('mongoose');
const { MongoMemoryServer, MongoMemoryReplSet } = require('mongodb-memory-server');
const env = require('../config/env');
const buildDemoSeedData = require('../scripts/seedDemo.data');
const seedDemo = require('../scripts/seedDemo');
const {
    Department, Shift, Employee, User, EmployeePosition, Contract, ShiftAssignment,
    Attendance, Overtime, LeaveRequest, Training, Payroll,
} = require('../models');

function useDatabase(t, mongo) {
    t.after(async () => {
        await mongoose.disconnect();
        await mongo.stop();
    });
    env.mongoUri = process.env.MONGODB_URI = mongo.getUri('seed_demo_test');
    process.env.ADMIN_PASSWORD = 'demo-test-only';
}

async function snapshot() {
    const result = {};
    for (const Model of [Department, Shift, Employee, User, EmployeePosition, Contract,
        ShiftAssignment, Attendance, Overtime, LeaveRequest, Training, Payroll]) {
        result[Model.modelName] = await Model.collection.find({}, { raw: true }).sort({ _id: 1 }).toArray();
    }
    return result;
}

test('demo uses the Vietnam calendar across a weekend and year boundary', () => {
    // Monday at 00:15 in Vietnam, still Sunday in UTC.
    const data = buildDemoSeedData(new Date('2025-01-05T17:15:00Z'));
    assert.deepEqual(data.overtime.map(row => [row.work_date.toISOString(), row.type]), [
        ['2025-01-05T00:00:00.000Z', 'Weekend'],
        ['2025-01-04T00:00:00.000Z', 'Weekend'],
        ['2025-01-03T00:00:00.000Z', 'Weekday'],
        ['2025-01-02T00:00:00.000Z', 'Weekday'],
    ]);
    assert.equal(data.attendance[0].check_in.toISOString(), '2025-01-05T01:08:00.000Z');
    assert.equal(data.attendance[2].check_out.toISOString(), '2025-01-06T01:05:00.000Z');
    assert.equal(data.payroll[0].month, 12);
    assert.equal(data.payroll[0].year, 2024);
});

test('standalone demo seed retains all overtime and rejects bad inputs before reset', async t => {
    useDatabase(t, await MongoMemoryServer.create());
    await seedDemo();
    const admin = await User.findOne({ username: 'admin' }).select('+password_hash');
    assert.ok(await bcrypt.compare(process.env.ADMIN_PASSWORD, admin.password_hash));
    assert.equal((await Employee.findById(admin.employee_id)).employee_code, 'ADMIN001');
    assert.equal(await Employee.countDocuments(), 7);
    assert.equal(await User.countDocuments(), 7);
    assert.equal(await Contract.countDocuments({ status: 'Approved' }), 6);
    assert.equal(await Payroll.countDocuments({ generated_by: admin._id }), 6);
    const overtime = await Overtime.find().sort({ work_date: -1 });
    assert.equal(overtime.length, 4);
    assert.match(overtime[1].reason, /Night Shift Extension/);
    assert.match(overtime[3].reason, /System Upgrade/);
    assert.equal(await Overtime.countDocuments({ reviewed_by: admin._id }), 3);

    const before = await snapshot();
    const password = process.env.ADMIN_PASSWORD;
    delete process.env.ADMIN_PASSWORD;
    try {
        await assert.rejects(seedDemo(), /ADMIN_PASSWORD is required/);
    } finally {
        process.env.ADMIN_PASSWORD = password;
    }
    assert.deepEqual(await snapshot(), before);

    // Skip bcrypt cost on repeated failure paths.
    t.mock.method(bcrypt, 'hash', async value => 'hash-' + value);
    const cases = [
        [data => { data.overtime[3].type = 'System Upgrade'; }, /Overtime\[3\].*type/],
        [data => { data.users[1].employee_code = 'UNKNOWN'; }, /Unknown employee_code/],
        [data => { data.users[0].employee_code = 'EMP001'; }, /invalid demo admin/],
        [data => { data.users[1].roles = ['Admin']; }, /additional demo admin/],
        [data => { data.users[1].username = 'ADMIN'; }, /Duplicate User.*username/],
        [data => { data.contracts[0].status = 'Unknown'; }, /Contract\[0\].*status/],
        [data => { data.attendance[0].shift_name = 'Missing'; }, /Unknown shift_name/],
        [data => { data.payroll.at(-1).month = 13; }, /Payroll\[5\].*month/],
        [data => { data.payroll.push({ ...data.payroll[0] }); }, /Duplicate Payroll.*employee_id, month, year/],
        [data => { data.training = []; }, /Empty demo collection: Training/],
    ];
    for (const [invalidate, error] of cases) {
        const data = buildDemoSeedData();
        invalidate(data);
        await assert.rejects(seedDemo(() => data), error);
        assert.deepEqual(await snapshot(), before);
    }
});

test('replica set rolls back every demo collection on a late write failure', async t => {
    useDatabase(t, await MongoMemoryReplSet.create({ replSet: { count: 1 } }));
    t.mock.method(bcrypt, 'hash', async value => 'hash-' + value);
    await seedDemo();
    const before = await snapshot();
    const insert = t.mock.method(Payroll, 'insertMany', async () => {
        throw new Error('simulated payroll write failure');
    });
    await assert.rejects(seedDemo(), /simulated payroll write failure/);
    assert.deepEqual(await snapshot(), before);
    insert.mock.restore();
    await seedDemo();
    assert.equal(await Overtime.countDocuments(), 4);
    assert.equal(await Payroll.countDocuments(), 6);
});
