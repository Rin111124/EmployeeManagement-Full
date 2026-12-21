process.env.NODE_ENV = 'test';

const { test, describe, before, after } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const os = require('os');
const mongoose = require('mongoose');
const { MongoMemoryServer } = require('mongodb-memory-server');

const VALID_BACKUP_KEY = '0123456789012345678901234567890101234567890123456789012345678901';
const WRONG_BACKUP_KEY = 'ffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffff';

describe('Disaster Recovery: Encrypted Backup & Restore Drill (Gate 5 / P2-DR-03)', () => {
    let sourceMongo;
    let targetMongo;
    let tempBackupDir;
    let backupResult;
    let performBackup;
    let performRestore;

    async function targetState() {
        const client = new mongoose.mongo.MongoClient(targetMongo.getUri());
        try {
            const db = client.db();
            const state = {};
            for (const { name } of await db.listCollections().toArray()) {
                const collection = db.collection(name);
                state[name] = {
                    documents: await collection.find({}, { raw: true }).sort({ _id: 1 }).toArray(),
                    indexes: await collection.indexes(),
                };
            }
            return state;
        } finally {
            await client.close();
        }
    }

    before(async () => {
        // Model initialization must not silently repair a missing index on the restored DB.
        mongoose.set('autoIndex', false);
        mongoose.set('autoCreate', false);
        process.env.BACKUP_ENCRYPTION_KEY = VALID_BACKUP_KEY;
        tempBackupDir = fs.mkdtempSync(path.join(os.tmpdir(), 'dr-drill-backup-'));
        process.env.BACKUP_OUT_DIR = tempBackupDir;

        // Import backup & restore modules dynamically
        const backupModule = await import('../../../scripts/backup/backup-encrypted-mongo.mjs');
        const restoreModule = await import('../../../scripts/backup/restore-encrypted-mongo.mjs');
        performBackup = backupModule.performBackup;
        performRestore = restoreModule.performRestore;

        // 1. Dựng source Mongo và nạp dữ liệu mẫu cho 4 collections cốt lõi
        sourceMongo = await MongoMemoryServer.create();
        process.env.MONGODB_URI = sourceMongo.getUri();

        await mongoose.connect(sourceMongo.getUri());
        const db = mongoose.connection.db;

        await db.collection('employees').createIndex({ employee_code: 1 }, { unique: true });
        // Seed Employees
        await db.collection('employees').insertMany([
            { employee_code: 'EMP001', full_name: 'Nguyen Van A', status: 'Active', department: 'Engineering' },
            { employee_code: 'EMP002', full_name: 'Tran Thi B', status: 'Active', department: 'HR' },
            { employee_code: 'EMP003', full_name: 'Le Van C', status: 'Terminated', department: 'Finance' },
        ]);

        // Seed Attendances
        await db.collection('attendances').insertMany([
            { employee_id: 'EMP001', check_in: new Date('2026-10-01T08:00:00Z'), check_out: new Date('2026-10-01T17:00:00Z') },
            { employee_id: 'EMP002', check_in: new Date('2026-10-01T08:30:00Z'), check_out: new Date('2026-10-01T17:30:00Z') },
        ]);

        // Seed Payrolls
        await db.collection('payrolls').insertMany([
            { employee_id: 'EMP001', month: '2026-09', net_salary: 25000000, status: 'Finalized' },
            { employee_id: 'EMP002', month: '2026-09', net_salary: 18000000, status: 'Finalized' },
        ]);

        // Seed Audit Logs
        await db.collection('audit_logs').insertMany([
            { action: 'PAYROLL_FINALIZE', target: 'Payroll:2026-09', timestamp: new Date() },
            { action: 'DEVICE_APPROVE', target: 'Device:kiosk-01', timestamp: new Date() },
        ]);

        await mongoose.disconnect();

        // 2. Dựng môi trường database cô lập thứ hai để làm target khôi phục
        targetMongo = await MongoMemoryServer.create();
    });

    after(async () => {
        await mongoose.disconnect();
        if (sourceMongo) await sourceMongo.stop();
        if (targetMongo) await targetMongo.stop();
        if (tempBackupDir && fs.existsSync(tempBackupDir)) {
            fs.rmSync(tempBackupDir, { recursive: true, force: true });
        }
    });

    test('DRILL-01: Thực hiện sao lưu mã hóa AES-256-GCM và tính toàn vẹn SHA-256', async () => {
        const startBackup = Date.now();
        backupResult = await performBackup(sourceMongo.getUri());
        const backupDurationMs = Date.now() - startBackup;

        assert.ok(backupResult.archivePath, 'Archive path must be returned');
        assert.ok(fs.existsSync(backupResult.archivePath), 'Archive file must exist');
        assert.ok(fs.existsSync(backupResult.metaPath), 'Metadata file must exist');

        const metadata = JSON.parse(fs.readFileSync(backupResult.metaPath, 'utf8'));
        assert.strictEqual(metadata.collectionsCount, 4);
        assert.strictEqual(metadata.documentCounts.employees, 3);
        assert.strictEqual(metadata.documentCounts.attendances, 2);
        assert.strictEqual(metadata.documentCounts.payrolls, 2);
        assert.strictEqual(metadata.documentCounts.audit_logs, 2);

        console.log(`[DRILL] Backup hoàn tất trong ${backupDurationMs}ms. Kích thước archive: ${metadata.sizeBytes} bytes.`);
    });

    test('DRILL-02: Khôi phục vào DB cô lập, kiểm tra kiểu BSON, chỉ mục và truy vấn', async () => {
        const startRestore = Date.now();
        await performRestore(backupResult.archivePath, targetMongo.getUri());
        const rtoMs = Date.now() - startRestore;

        console.log(`[DRILL] Thời gian nạp bản sao vào MongoDB thử nghiệm: ${rtoMs}ms`);
        assert.ok(rtoMs <= 4 * 60 * 60 * 1000, 'Thời gian nạp bản sao vượt 4 giờ');

        // Kết nối vào Target DB để đối chiếu dữ liệu
        await mongoose.connect(targetMongo.getUri());
        const targetDb = mongoose.connection.db;

        const employees = await targetDb.collection('employees').find({}).sort({ employee_code: 1 }).toArray();
        const attendances = await targetDb.collection('attendances').find({}).toArray();
        const payrolls = await targetDb.collection('payrolls').find({}).toArray();
        const auditLogs = await targetDb.collection('audit_logs').find({}).toArray();

        assert.ok(employees[0]._id instanceof mongoose.Types.ObjectId);
        assert.ok(attendances[0].check_in instanceof Date);
        const matching = await targetDb.collection('attendances').countDocuments({
            check_in: { $gte: new Date('2026-10-01T00:00:00Z'), $lt: new Date('2026-10-02T00:00:00Z') },
        });
        assert.equal(matching, 2);
        const Employee = require('../models/employee');
        assert.equal((await Employee.findById(String(employees[0]._id))).employee_code, 'EMP001');
        assert.ok((await targetDb.collection('employees').indexes()).some(i => i.unique && i.key.employee_code === 1));

        assert.strictEqual(employees.length, 3, 'Employees count must match source exactly');
        assert.strictEqual(attendances.length, 2, 'Attendances count must match source exactly');
        assert.strictEqual(payrolls.length, 2, 'Payrolls count must match source exactly');
        assert.strictEqual(auditLogs.length, 2, 'Audit logs count must match source exactly');

        // Kiểm tra nội dung chi tiết
        assert.strictEqual(employees[0].employee_code, 'EMP001');
        assert.strictEqual(payrolls[0].status, 'Finalized');
        assert.ok(auditLogs.some(entry => entry.action === 'PAYROLL_FINALIZE'));

        await mongoose.disconnect();
    });

    test('DRILL-03: Thất bại fail-closed khi giải mã bằng sai khóa (Wrong Key)', async () => {
        const before = await targetState();
        process.env.BACKUP_ENCRYPTION_KEY = WRONG_BACKUP_KEY;
        try {
            await assert.rejects(performRestore(backupResult.archivePath, targetMongo.getUri()), /authenticat/i);
        } finally {
            process.env.BACKUP_ENCRYPTION_KEY = VALID_BACKUP_KEY;
        }
        assert.deepEqual(await targetState(), before);
    });

    test('DRILL-04: Thất bại fail-closed khi file archive bị can thiệp byte (Tamper/Corruption check)', async () => {
        const tamperedPath = path.join(tempBackupDir, 'tampered-archive.enc');
        const originalBytes = fs.readFileSync(backupResult.archivePath);

        // Đảo 1 byte ở giữa file payload
        const tamperedBytes = Buffer.from(originalBytes);
        tamperedBytes[45] ^= 0xff;
        fs.writeFileSync(tamperedPath, tamperedBytes);

        const before = await targetState();
        await assert.rejects(performRestore(tamperedPath, targetMongo.getUri()), /authenticat/i);
        fs.copyFileSync(backupResult.metaPath, tamperedPath.replace(/\.enc$/, '.meta.json'));
        await assert.rejects(performRestore(tamperedPath, targetMongo.getUri()), /checksum mismatch/i);
        assert.deepEqual(await targetState(), before);
    });

    test('DRILL-05: Lỗi dựng chỉ mục phải giữ nguyên dữ liệu đích và dọn các bảng tạm', async () => {
        const { encryptBackupArchive } = await import('../../../scripts/backup/backup-archive.mjs');
        const { deriveBackupKey } = await import('../../../scripts/backup/backup-key.mjs');
        const before = await targetState();
        const invalid = path.join(tempBackupDir, 'duplicate.enc');
        const doc = id => mongoose.mongo.BSON.serialize({ _id: id, employee_code: 'DUP' }).toString('base64');
        // A valid first collection must not replace live payroll before the second index is built.
        const archive = {
            version: '2.0', timestamp: new Date().toISOString(),
            collections: { payrolls: [], employees: [doc(1), doc(2)] },
            indexes: { payrolls: [], employees: [{ name: 'code', key: { employee_code: 1 }, unique: true }] },
        };
        fs.writeFileSync(invalid, encryptBackupArchive(Buffer.from(JSON.stringify(archive)), deriveBackupKey()));
        await assert.rejects(performRestore(invalid, targetMongo.getUri()), { code: 11000 });
        assert.deepEqual(await targetState(), before);
    });
});
