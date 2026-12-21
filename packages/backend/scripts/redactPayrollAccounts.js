'use strict';

const mongoose = require('mongoose');

async function redactPayrollAccounts(db, { apply = false } = {}) {
    const payroll = db.collection('payroll');
    const field = 'calculation_details.bank_payout.account_number_decrypted';
    const filter = { [field]: { $exists: true } };
    if (!apply) return { matched: await payroll.countDocuments(filter), modified: 0 };
    const result = await payroll.updateMany(filter, { $unset: { [field]: 1 } });
    return { matched: result.matchedCount, modified: result.modifiedCount };
}

async function main() {
    require('dotenv').config({ path: require('node:path').resolve(__dirname, '../.env') });
    const apply = process.argv.includes('--apply');
    if (!process.env.MONGODB_URI) throw new Error('MONGODB_URI is required');
    await mongoose.connect(process.env.MONGODB_URI);
    try {
        const result = await redactPayrollAccounts(mongoose.connection.db, { apply });
        console.log({ mode: apply ? 'apply' : 'dry-run', ...result });
    } finally {
        await mongoose.disconnect();
    }
}

if (require.main === module) {
    main().catch(error => {
        console.error('Payroll redaction failed', error.name, error.code);
        process.exitCode = 1;
    });
}

module.exports = { redactPayrollAccounts };
