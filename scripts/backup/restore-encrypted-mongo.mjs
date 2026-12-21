#!/usr/bin/env node

/**
 * scripts/backup/restore-encrypted-mongo.mjs
 *
 * Restore an encrypted MongoDB backup archive.
 * Verifies SHA-256 checksum and AES-256-GCM auth tag before restoring.
 *
 * Usage:
 *   node scripts/backup/restore-encrypted-mongo.mjs <path-to-archive.enc>
 */

import fs from 'fs';
import { pathToFileURL } from 'node:url';
import path from 'path';
import crypto from 'crypto';
import { createRequire } from 'module';
import { deriveBackupKey } from './backup-key.mjs';
import { decryptBackupArchive } from './backup-archive.mjs';

const _require = createRequire(import.meta.url);
const mongoose = (() => {
    try { return _require('mongoose'); } catch {
        try { return _require(path.resolve(process.cwd(), 'packages/backend/node_modules/mongoose')); } catch {
            return _require('../../packages/backend/node_modules/mongoose');
        }
    }
})();

async function performRestore(archivePath, targetUri = null) {
    const mongoUri = targetUri || process.env.MONGODB_URI || 'mongodb://127.0.0.1:27017/employee_management';
    const key = deriveBackupKey();
    if (!archivePath || !fs.existsSync(archivePath)) {
        throw new Error(`Archive file not found: ${archivePath}`);
    }

    const payload = fs.readFileSync(archivePath);
    if (payload.length < 33) throw new Error('Corrupt or invalid backup file: file is too small');

    // 1. Verify metadata checksum if available
    const metaPath = archivePath.replace(/\.enc$/, '.meta.json');
    if (fs.existsSync(metaPath)) {
        const metadata = JSON.parse(fs.readFileSync(metaPath, 'utf8'));
        const calculatedHash = crypto.createHash('sha256').update(payload).digest('hex');
        if (metadata.sha256 && metadata.sha256 !== calculatedHash) {
            throw new Error(`Checksum mismatch! File may be corrupted or tampered. Expected ${metadata.sha256}, calculated ${calculatedHash}`);
        }
        console.log(`[RESTORE] Integrity check passed (SHA256 verified).`);
    }

    // 2. Authenticate, decrypt, decompress, and parse the versioned archive.
    const decrypted = decryptBackupArchive(payload, key);
    const backupData = JSON.parse(decrypted.toString('utf8'));

    console.log(`[RESTORE] Archive timestamp: ${backupData.timestamp}`);
    if (!['1.0', '2.0'].includes(backupData.version)) throw new Error('Unsupported backup format');
    const legacy = backupData.version === '1.0';
    if (legacy) console.warn('[RESTORE] Legacy JSON backup cannot recover original BSON types or missing indexes.');

    await mongoose.connect(mongoUri);
    const db = mongoose.connection.db;
    const staged = new Map();
    try {
        // Verify all documents and build all indexes before replacing any collection.
        for (const [name, entries] of Object.entries(backupData.collections)) {
            if (!Array.isArray(entries) || name.startsWith('system.')) throw new Error('Invalid backup collection');
            const temp = await db.createCollection('restore_' + crypto.randomUUID());
            staged.set(name, temp);
            for (let offset = 0; offset < entries.length; offset += 500) {
                const batch = entries.slice(offset, offset + 500);
                const documents = legacy ? batch : batch.map(entry => mongoose.mongo.BSON.deserialize(
                    Buffer.from(entry, 'base64'), { promoteValues: false },
                ));
                await temp.insertMany(documents);
            }
            let indexes = backupData.indexes?.[name];
            if (legacy) {
                const exists = await db.listCollections({ name }).hasNext();
                indexes = exists ? (await db.collection(name).indexes())
                    .filter(index => index.name !== '_id_').map(({ v, ns, ...spec }) => spec) : [];
            }
            if (!Array.isArray(indexes)) throw new Error('Missing index definitions for ' + name);
            if (indexes.length) await temp.createIndexes(indexes);
        }
        for (const [name, temp] of staged) {
            await temp.rename(name, { dropTarget: true });
            staged.delete(name);
            console.log(`[RESTORE]   - ${name}: restored ${backupData.collections[name].length} documents.`);
        }
        console.log('[RESTORE] Restore completed successfully.');
    } finally {
        await Promise.allSettled([...staged.values()].map(temp => temp.drop()));
        await mongoose.disconnect();
    }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
    const targetArchive = process.argv[2];
    if (!targetArchive) {
        console.error('Usage: node scripts/backup/restore-encrypted-mongo.mjs <path-to-archive.enc>');
        process.exit(1);
    }
    performRestore(targetArchive).catch((err) => {
        console.error('[RESTORE] âŒ Restore failed:', err);
        process.exit(1);
    });
}

export { performRestore };

