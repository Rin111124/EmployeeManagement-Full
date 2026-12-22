'use strict';

const mongoose = require('mongoose');
const { randomUUID } = require('node:crypto');
const { setTimeout: wait } = require('node:timers/promises');
const { AsyncLocalStorage } = require('node:async_hooks');
const AppError = require('../utils/AppError');
const Payroll = require('../models/payroll');

const held = new AsyncLocalStorage();
const CATALOG = 'payroll-catalog';
const leaseMs = 120000;

function employeeKey(id) {
    return String(id?._id || id).toLowerCase();
}

// The server and worker may be separate processes, including on standalone MongoDB.
// Always acquire employee keys in order. Configuration changes share the catalog
// key with finalization, but don't serialize ordinary scans across employees.
async function withLocks(ids, operation) {
    const parent = held.getStore();
    const keys = [...new Set(ids.filter(Boolean).map(employeeKey))].sort();
    const missing = keys.filter(key => !parent?.keys.has(key));
    if (!missing.length) return operation();
    const collection = mongoose.connection.collection('payroll_write_locks');
    const owner = randomUUID();
    const deadline = Date.now() + 5000;
    const acquired = [];
    try {
        for (const _id of missing) {
            for (;;) {
                try {
                    await collection.updateOne(
                        { _id, expires: { $lte: new Date() } },
                        { $set: { owner, expires: new Date(Date.now() + leaseMs) } },
                        { upsert: true },
                    );
                    acquired.push(_id);
                    break;
                } catch (error) {
                    if (error.code !== 11000) throw error;
                    if (Date.now() >= deadline) throw new AppError('Payroll inputs are being updated. Retry.', 409);
                    await wait(15 + Math.random() * 25);
                }
            }
        }
        const assertOwned = async () => {
            await parent?.assertOwned();
            const result = await collection.updateMany(
                { _id: { $in: acquired }, owner, expires: { $gt: new Date() } },
                { $set: { expires: new Date(Date.now() + leaseMs) } },
            );
            if (result.matchedCount !== acquired.length) throw new AppError('Payroll write lock expired. Retry.', 409);
        };
        return await held.run({ keys: new Set([...(parent?.keys || []), ...missing]), assertOwned }, operation);
    } finally {
        if (acquired.length) await collection.deleteMany({ _id: { $in: acquired }, owner });
    }
}

function period(date) {
    const d = new Date(date);
    if (!Number.isFinite(+d)) throw new AppError('Invalid payroll date', 400);
    return d.getUTCFullYear() * 12 + d.getUTCMonth() + 1;
}

async function assertOpen(employee, from, to = from) {
    const first = period(from);
    const last = period(to);
    const finalized = await Payroll.find({ employee_id: employee, status: 'Finalized' }).select('month year').lean();
    if (finalized.some(p => p.year * 12 + p.month >= first && p.year * 12 + p.month <= last)) {
        throw new AppError('Payroll period is finalized. Submit a payroll adjustment.', 409);
    }
}

async function writePeriod(employee, from, to, operation) {
    return withLocks([employee], async () => {
        await assertOpen(employee, from, to);
        return operation();
    });
}

module.exports = { withLocks, assertOpen, writePeriod, CATALOG, assertOwned: () => held.getStore()?.assertOwned() };
