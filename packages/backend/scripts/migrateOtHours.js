/**
 * Migration: Rename `ot_hours` → `calculated_ot_hours` in the attendance collection.
 *
 * Background:
 *   `ot_hours` was automatically computed at check-out but was NEVER used in payroll.
 *   Payroll only uses approved Overtime records. The old name caused confusion for HR
 *   who assumed it represented paid overtime. The field is renamed to `calculated_ot_hours`
 *   to make its informational-only nature explicit.
 *
 * Usage:
 *   node scripts/migrateOtHours.js
 *
 * Safe to re-run: uses $rename which is a no-op on documents that already have
 * `calculated_ot_hours` and don't have `ot_hours`.
 */

'use strict';

require('dotenv').config();

const mongoose = require('mongoose');
const env = require('../config/env');

async function main() {
    console.log('[migrateOtHours] Connecting to MongoDB...');
    await mongoose.connect(env.mongoUri);
    console.log('[migrateOtHours] Connected.');

    const db = mongoose.connection.db;
    const collection = db.collection('attendance');

    // Count documents that still have the old field name
    const pendingCount = await collection.countDocuments({ ot_hours: { $exists: true } });
    console.log(`[migrateOtHours] Documents with 'ot_hours' field: ${pendingCount}`);

    if (pendingCount === 0) {
        console.log('[migrateOtHours] Nothing to migrate. Exiting.');
        await mongoose.disconnect();
        return;
    }

    // $rename atomically renames the field on every matching document.
    // Documents that already have `calculated_ot_hours` (and no `ot_hours`) are unaffected.
    const result = await collection.updateMany(
        { ot_hours: { $exists: true } },
        { $rename: { ot_hours: 'calculated_ot_hours' } }
    );

    console.log(
        `[migrateOtHours] Migration complete. ` +
        `Matched: ${result.matchedCount}, Modified: ${result.modifiedCount}`
    );

    await mongoose.disconnect();
    console.log('[migrateOtHours] Disconnected. Done.');
}

main().catch((err) => {
    console.error('[migrateOtHours] Fatal error:', err);
    process.exit(1);
});
