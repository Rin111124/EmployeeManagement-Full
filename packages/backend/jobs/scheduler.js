'use strict';

/**
 * Scheduler — tập trung quản lý tất cả các cron job của backend.
 *
 * Hiện tại bao gồm:
 *   - MissingCheckout Auto-Detection: chạy lúc 22:30 VN (= 15:30 UTC) mỗi ngày.
 *
 * Yêu cầu: package "node-cron" phải được cài đặt.
 *   npm install node-cron
 * (node-cron chưa có trong package.json — cần chạy lệnh trên trước khi khởi động server)
 */

const cron = require('node-cron');
const logger = require('../utils/logger');
const { detectMissingCheckouts } = require('./missingCheckoutDetector.job');

/** Map lưu các task đang chạy, key là tên job */
const activeTasks = new Map();

/**
 * Đăng ký job phát hiện missing checkout.
 * Schedule: '30 15 * * *' — 15:30 UTC mỗi ngày = 22:30 VN (UTC+7).
 */
function registerMissingCheckoutJob() {
    const SCHEDULE = '30 15 * * *';
    const JOB_NAME = 'missing-checkout-detector';

    const task = cron.schedule(SCHEDULE, async () => {
        logger.info(`[Scheduler] Running job: ${JOB_NAME}`);
        try {
            const result = await detectMissingCheckouts();
            logger.info(`[Scheduler] Job ${JOB_NAME} finished`, { result });
        } catch (err) {
            logger.error(`[Scheduler] Job ${JOB_NAME} failed`, {
                error: err.message,
                stack: err.stack,
            });
        }
    });

    activeTasks.set(JOB_NAME, task);
    logger.info(`[Scheduler] Registered job: ${JOB_NAME}`, { schedule: SCHEDULE });
}

/**
 * Khởi động tất cả các scheduled jobs.
 * Gọi sau khi server lắng nghe thành công.
 */
function startScheduler() {
    logger.info('[Scheduler] Starting all scheduled jobs...');
    registerMissingCheckoutJob();
    logger.info(`[Scheduler] ${activeTasks.size} job(s) scheduled`);
}

/**
 * Dừng tất cả các scheduled jobs (dùng khi graceful shutdown).
 */
function stopScheduler() {
    logger.info('[Scheduler] Stopping all scheduled jobs...');
    for (const [name, task] of activeTasks.entries()) {
        task.stop();
        logger.info(`[Scheduler] Stopped job: ${name}`);
    }
    activeTasks.clear();
}

module.exports = { startScheduler, stopScheduler };
