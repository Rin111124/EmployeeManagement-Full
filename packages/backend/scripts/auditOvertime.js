'use strict';

const { mongo: { MongoClient } } = require('mongoose');
const { overtimeKey, overtimeType } = require('../utils/overtime');

// Native read operations only. Never create indexes, fix rows, or include reasons in the report.
async function auditOvertime(db, { details = false } = {}) {
    const report = {
        scanned: 0, legacyTypes: 0, invalidRows: 0, duplicateGroups: 0,
        multipleApproved: 0, finalizedAtRisk: 0,
        ...(details && { groups: [], invalidIds: [] }),
    };
    const rows = db.collection('overtime').find({ status: { $in: ['Approved', 'Pending'] } },
        { projection: { employee_id: 1, work_date: 1, type: 1, reason: 1, hours: 1, status: 1 } })
        .sort({ employee_id: 1, work_date: 1 });
    const groups = new Map();
    let current;
    async function flush() {
        for (const group of groups.values()) {
            if (group.length < 2) continue;
            report.duplicateGroups++;
            const first = group[0];
            const approved = group.filter(row => row.status === 'Approved').length;
            const date = first.work_date;
            const payroll = await db.collection('payroll').findOne({
                employee_id: first.employee_id, month: date.getUTCMonth() + 1, year: date.getUTCFullYear(),
            }, { projection: { status: 1 } });
            if (approved > 1) {
                report.multipleApproved++;
                if (payroll?.status === 'Finalized') report.finalizedAtRisk++;
            }
            if (details) report.groups.push({
                work_date: date.toISOString().slice(0, 10),
                type: overtimeType(first.type), hours: first.hours, payroll_status: payroll?.status ?? null,
                requests: group.map(row => ({ id: row._id, status: row.status })),
            });
        }
        groups.clear();
    }
    for await (const row of rows) {
        report.scanned++;
        const type = overtimeType(row.type);
        if (!type || !row.employee_id || !(row.work_date instanceof Date) ||
            !Number.isFinite(+row.work_date) || !Number.isFinite(row.hours) || row.hours <= 0) {
            report.invalidRows++;
            if (details) report.invalidIds.push(row._id);
            continue;
        }
        if (row.type !== type) report.legacyTypes++;
        const scope = String(row.employee_id) + '/' + row.work_date.toISOString().slice(0, 10);
        if (current !== scope) {
            await flush();
            current = scope;
        }
        const key = overtimeKey(row);
        if (!groups.has(key)) groups.set(key, []);
        groups.get(key).push(row);
    }
    await flush();
    return report;
}

async function main() {
    require('dotenv').config({ path: require('node:path').resolve(__dirname, '../.env'), quiet: true });
    if (!process.env.MONGODB_URI) throw new Error('MONGODB_URI is required');
    const client = new MongoClient(process.env.MONGODB_URI, { serverSelectionTimeoutMS: 5000 });
    try {
        await client.connect();
        const result = await auditOvertime(client.db(), { details: process.argv.includes('--details') });
        console.log(JSON.stringify(result, null, 2));
    } finally {
        await client.close();
    }
}

if (require.main === module) main().catch(error => {
    console.error('Overtime audit failed', error.name, error.code || error.cause?.code || '');
    process.exitCode = 1;
});

module.exports = { auditOvertime };
