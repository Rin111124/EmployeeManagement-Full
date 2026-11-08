const mongoose = require('mongoose');

async function migrateAllDates() {
    console.log('Connecting to MongoDB...');
    await mongoose.connect('mongodb://127.0.0.1:27017/employee_management');
    const db = mongoose.connection.db;

    // 1. Migrate attendance
    console.log('\n--- 1. Migrating attendance collection ---');
    const attCursor = db.collection('attendance').find({
        $or: [
            { work_date: { $type: 'string' } },
            { check_in: { $type: 'string' } },
            { check_out: { $type: 'string' } },
        ],
    });

    let attBulk = [];
    let attCount = 0;
    while (await attCursor.hasNext()) {
        const doc = await attCursor.next();
        const setFields = {};
        if (typeof doc.work_date === 'string' && doc.work_date) {
            setFields.work_date = new Date(doc.work_date);
        }
        if (typeof doc.check_in === 'string' && doc.check_in) {
            setFields.check_in = new Date(doc.check_in);
        }
        if (typeof doc.check_out === 'string' && doc.check_out) {
            setFields.check_out = new Date(doc.check_out);
        }

        if (Object.keys(setFields).length > 0) {
            attBulk.push({
                updateOne: {
                    filter: { _id: doc._id },
                    update: { $set: setFields },
                },
            });
        }

        if (attBulk.length >= 1000) {
            await db.collection('attendance').bulkWrite(attBulk);
            attCount += attBulk.length;
            process.stdout.write(`Migrated ${attCount} attendance records...\r`);
            attBulk = [];
        }
    }
    if (attBulk.length > 0) {
        await db.collection('attendance').bulkWrite(attBulk);
        attCount += attBulk.length;
    }
    console.log(`Migrated total ${attCount} attendance records.`);

    // 2. Migrate overtime
    console.log('\n--- 2. Migrating overtime collection ---');
    const otCursor = db.collection('overtime').find({
        work_date: { $type: 'string' },
    });
    let otBulk = [];
    let otCount = 0;
    while (await otCursor.hasNext()) {
        const doc = await otCursor.next();
        if (typeof doc.work_date === 'string' && doc.work_date) {
            otBulk.push({
                updateOne: {
                    filter: { _id: doc._id },
                    update: { $set: { work_date: new Date(doc.work_date) } },
                },
            });
        }
        if (otBulk.length >= 1000) {
            await db.collection('overtime').bulkWrite(otBulk);
            otCount += otBulk.length;
            otBulk = [];
        }
    }
    if (otBulk.length > 0) {
        await db.collection('overtime').bulkWrite(otBulk);
        otCount += otBulk.length;
    }
    console.log(`Migrated total ${otCount} overtime records.`);

    // 3. Migrate shift_assignments
    console.log('\n--- 3. Migrating shift_assignments collection ---');
    const shiftCursor = db.collection('shift_assignments').find({
        work_date: { $type: 'string' },
    });
    let shiftBulk = [];
    let shiftCount = 0;
    while (await shiftCursor.hasNext()) {
        const doc = await shiftCursor.next();
        if (typeof doc.work_date === 'string' && doc.work_date) {
            shiftBulk.push({
                updateOne: {
                    filter: { _id: doc._id },
                    update: { $set: { work_date: new Date(doc.work_date) } },
                },
            });
        }
        if (shiftBulk.length >= 1000) {
            await db.collection('shift_assignments').bulkWrite(shiftBulk);
            shiftCount += shiftBulk.length;
            process.stdout.write(`Migrated ${shiftCount} shift assignment records...\r`);
            shiftBulk = [];
        }
    }
    if (shiftBulk.length > 0) {
        await db.collection('shift_assignments').bulkWrite(shiftBulk);
        shiftCount += shiftBulk.length;
    }
    console.log(`Migrated total ${shiftCount} shift assignment records.`);

    // 4. Verify contracts
    console.log('\n--- 4. Checking contracts collection ---');
    const contractCursor = db.collection('contracts').find({
        $or: [
            { start_date: { $type: 'string' } },
            { end_date: { $type: 'string' } },
        ],
    });
    let contractBulk = [];
    let contractCount = 0;
    while (await contractCursor.hasNext()) {
        const doc = await contractCursor.next();
        const setFields = {};
        if (typeof doc.start_date === 'string' && doc.start_date) {
            setFields.start_date = new Date(doc.start_date);
        }
        if (typeof doc.end_date === 'string' && doc.end_date) {
            setFields.end_date = new Date(doc.end_date);
        }
        if (Object.keys(setFields).length > 0) {
            contractBulk.push({
                updateOne: {
                    filter: { _id: doc._id },
                    update: { $set: setFields },
                },
            });
        }
    }
    if (contractBulk.length > 0) {
        await db.collection('contracts').bulkWrite(contractBulk);
        contractCount = contractBulk.length;
    }
    console.log(`Migrated total ${contractCount} contract records.`);

    console.log('\n--- Migration Finished! Verifying remaining string counts ---');
    const remainingAtt = await db.collection('attendance').countDocuments({ work_date: { $type: 'string' } });
    const remainingOt = await db.collection('overtime').countDocuments({ work_date: { $type: 'string' } });
    const remainingShift = await db.collection('shift_assignments').countDocuments({ work_date: { $type: 'string' } });
    const remainingContract = await db.collection('contracts').countDocuments({ start_date: { $type: 'string' } });

    console.log('Remaining string dates:', {
        attendance: remainingAtt,
        overtime: remainingOt,
        shift_assignments: remainingShift,
        contracts: remainingContract,
    });

    await mongoose.disconnect();
    console.log('MongoDB disconnected.');
}

migrateAllDates().catch((err) => {
    console.error('Migration failed:', err);
    process.exit(1);
});
