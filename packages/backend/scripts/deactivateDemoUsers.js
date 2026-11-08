/**
 * deactivateDemoUsers.js
 *
 * Scans the database for demo, test, or default-seeded accounts and
 * deactivates them to prevent unauthorized access in production/staging.
 *
 * Usage:
 *   node scripts/deactivateDemoUsers.js --dry-run
 *   node scripts/deactivateDemoUsers.js --apply
 */

const bcrypt = require('bcryptjs');
const mongoose = require('mongoose');
const connectDB = require('../config/db');
const { User } = require('../models');

const KNOWN_DEMO_USERNAMES = [
    'admin', // default demo admin if not properly renamed/hardened
    'hr.khoa',
    'an.nguyen',
    'ha.tran',
    'huy.le',
    'linh.pham',
    'ngoc.bui',
];

const KNOWN_WEAK_PASSWORDS = [
    'password123',
    'admin',
    'admin123',
    'Admin@123456',
    '12345678',
    'password',
];

async function scanAndDeactivateDemoUsers(options = { apply: false }) {
    await connectDB();
    console.log(`[DEACTIVATE-DEMO] Scanning for active demo users (Mode: ${options.apply ? 'APPLY' : 'DRY-RUN'})...`);

    const users = await User.find({ is_active: { $ne: false } }).select('+password_hash username roles is_active');
    const flaggedUsers = [];

    for (const user of users) {
        let isDemo = false;
        let reason = '';

        // 1. Username check
        if (KNOWN_DEMO_USERNAMES.includes(user.username.toLowerCase())) {
            isDemo = true;
            reason = `Matches known demo seed username: ${user.username}`;
        } else if (/^(emp|pro)\d{3,}$/i.test(user.username)) {
            // Check if password is default
            if (user.password_hash) {
                for (const weakPwd of KNOWN_WEAK_PASSWORDS) {
                    const match = await bcrypt.compare(weakPwd, user.password_hash);
                    if (match) {
                        isDemo = true;
                        reason = `Pattern username ${user.username} with default weak password (${weakPwd})`;
                        break;
                    }
                }
            }
        } else if (user.password_hash) {
            // General weak password check for active users
            for (const weakPwd of KNOWN_WEAK_PASSWORDS) {
                const match = await bcrypt.compare(weakPwd, user.password_hash);
                if (match) {
                    isDemo = true;
                    reason = `Account uses known insecure demo password (${weakPwd})`;
                    break;
                }
            }
        }

        if (isDemo) {
            flaggedUsers.push({ user, reason });
        }
    }

    console.log(`[DEACTIVATE-DEMO] Found ${flaggedUsers.length} active demo/insecure account(s).`);

    for (const item of flaggedUsers) {
        console.log(`  - [FLAGGED] ${item.user.username} (Roles: ${item.user.roles?.join(', ')}): ${item.reason}`);
        if (options.apply) {
            item.user.is_active = false;
            item.user.refresh_tokens = [];
            await item.user.save();
            console.log(`    -> Deactivated account ${item.user.username} and cleared sessions.`);
        }
    }

    if (!options.apply && flaggedUsers.length > 0) {
        console.log('\n[DEACTIVATE-DEMO] To deactivate these accounts, re-run with --apply');
    }

    return flaggedUsers;
}

if (require.main === module) {
    const apply = process.argv.includes('--apply');
    scanAndDeactivateDemoUsers({ apply })
        .then(() => {
            console.log('[DEACTIVATE-DEMO] Completed.');
            process.exit(0);
        })
        .catch((err) => {
            console.error('[DEACTIVATE-DEMO] Error:', err);
            process.exit(1);
        });
}

module.exports = {
    scanAndDeactivateDemoUsers,
    KNOWN_DEMO_USERNAMES,
    KNOWN_WEAK_PASSWORDS,
};

