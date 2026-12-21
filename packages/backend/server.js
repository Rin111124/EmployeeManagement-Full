// Sentry MUST be initialized before any other require so it can instrument
// Node.js modules (http, mongoose, etc.) via require hooks.
require('./config/sentry').init();

const app = require('./app');
const connectDatabase = require('./loaders/database.loader');
const env = require('./config/env');
const logger = require('./utils/logger');
const socketManager = require('./utils/socket');
const os = require('os');
const http = require('http');

async function bootstrap() {
    try {
        logger.info('Starting server bootstrap...');
        
        // 1. Kết nối Database
        await connectDatabase();
        const SyncSignatureUse = require('./models/syncSignatureUse');
        await SyncSignatureUse.createIndexes();
        logger.info('Database handshake successful');

        // 2. Lấy IP mạng cục bộ để hiển thị
        const networkInterfaces = os.networkInterfaces();
        let localIp = 'localhost';
        for (const name of Object.keys(networkInterfaces)) {
            for (const net of networkInterfaces[name]) {
                if (net.family === 'IPv4' && !net.internal) {
                    localIp = net.address;
                    break;
                }
            }
        }

        // 3. Khởi động HTTP server
        const httpServer = http.createServer(app);

        // 4. Khởi tạo Socket.IO qua module singleton (thay thế global.io)
        const { allowedOrigins } = require('./config/cors');
        socketManager.init(httpServer, allowedOrigins);

        const { startAttendanceDirectorySync } = require('./services/attendanceDirectorySync.service');
        const { startRetentionWorker } = require('./workers/retention.worker');
        const { startScheduler } = require('./jobs/scheduler');
        const { syncOrganizationChatGroups } = require('./services/chat.service');
        startAttendanceDirectorySync();
        startRetentionWorker();
        syncOrganizationChatGroups().catch((err) => {
            logger.warn('Failed to auto-sync org chat groups on bootstrap', { error: err.message });
        });

        httpServer.listen(env.port, '0.0.0.0', () => {
            logger.info('Server network interface bound', { 
                port: env.port, 
                host: '0.0.0.0' 
            });
            
            console.log('\n' + '='.repeat(50));
            console.log(`🚀 BACKEND ĐÃ SẴN SÀNG HOẠT ĐỘNG!`);
            console.log(`🏠 Local:   http://localhost:${env.port}`);
            console.log(`🌐 Network: http://${localIp}:${env.port}`);
            console.log(`⚡ WebSocket: Bật (socket.io)`);
            console.log('='.repeat(50) + '\n');

            // Khởi động scheduled jobs sau khi server đã lắng nghe thành công
            startScheduler();
            const { preloadOllama } = require('./services/chatbot.service');
            const start = Date.now();
            void preloadOllama().then(loaded => {
                if (loaded) logger.info('Ollama model loaded', { durationMs: Date.now() - start });
            }).catch(() => logger.warn('Ollama preload failed. The Agent can still use the database fallback.'));
        });

        // 5. Khởi động BullMQ workers (graceful — chỉ start nếu Redis sẵn sàng)
        try {
            const { isRedisAvailable } = require('./config/redis');
            const redisOnline = await isRedisAvailable();
            if (redisOnline) {
                const { startPayrollWorker } = require('./workers/payroll.worker');
                startPayrollWorker();
                logger.info('Payroll worker started');
            } else {
                logger.warn('Redis is offline or not configured — Payroll background worker is disabled. (Bulk background jobs require Redis).');
            }
        } catch (err) {
            logger.warn('Payroll worker could not start', {
                error: err.message,
            });
        }

    } catch (error) {
        logger.error('CRITICAL: Failed to bootstrap server', { 
            error: error.message,
            stack: error.stack 
        });
        process.exit(1);
    }
}

bootstrap();
