require('dotenv').config();
const env = require('../config/env');

const SYNC_SECRET = env.syncSecret;

// Warn once at startup if sync is disabled
if (!SYNC_SECRET) {
    console.warn(
        '[SYNC] WARNING: SYNC_SECRET env var is not set. ' +
        'Attendance records will NOT be pushed to the Admin system. ' +
        'Set SYNC_SECRET in your .env file to enable sync.'
    );
}

const { enqueueAttendanceEvent, processOutboxBatch } = require('./outbox.service');

// An interrupted enqueue leaves the scan's sync_event_id available for recovery.
async function pushAttendanceToAdmin(record, options = {}) {
    const outboxEvent = await enqueueAttendanceEvent({
        employee_id: record.employee_id,
        check_in: record.check_in,
        check_out: record.check_out,
        device_id: record.device_id,
        confidence: record.confidence,
        method: record.method || 'face',
        review_status: record.review_status || 'none',
        review_reason: record.review_reason || null,
        is_offline: Boolean(record.is_offline),
        offline_captured_at: record.offline_captured_at || null,
    }, { ...options, eventId: record.sync_event_id });

    if (record.sync_event_id) {
        // A concurrent checkout may already have installed a newer event.
        await record.constructor.updateOne({ _id: record._id, sync_event_id: record.sync_event_id },
            { $unset: { sync_event_id: 1 } }, { session: options.session });
    }
    if (!options.deferDelivery) processOutboxBatch().catch((err) => {
        console.error('[SYNC_OUTBOX] Immediate sync trigger failed:', err.message);
    });

    return outboxEvent;
}

module.exports = { pushAttendanceToAdmin };

