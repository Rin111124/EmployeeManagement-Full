require('dotenv').config();
const mongoose = require('mongoose');
const env = require('../config/env');
const chatbotService = require('../services/chatbot.service');
const { Employee, User, Attendance, Payroll } = require('../models');

async function runBenchmark() {
    console.log('========================================================================');
    console.log('   BENCHMARK HIỆU NĂNG VÀ ĐỘ TRỄ CHATBOT TRÊN MÁY THỰC TẾ               ');
    console.log('========================================================================');
    console.log(`- Môi trường: Local Laptop (AMD Ryzen CPU, On-Premises)`);
    console.log(`- CSDL: MongoDB @ ${env.mongoUri.replace(/:[^:@]+@/, ':****@')}`);
    console.log(`- Ollama Host: ${env.ollamaHost}`);
    console.log(`- Ollama Model: ${env.ollamaModel}`);
    console.log(`- Cấu hình Chatbot Provider hiện tại: ${env.chatbotProvider}`);
    console.log('------------------------------------------------------------------------\n');

    await mongoose.connect(env.mongoUri);

    let adminUser = await User.findOne({ roles: 'Admin' }).lean();
    let empUser = await User.findOne({ roles: 'Employee' }).lean();

    if (!adminUser) {
        adminUser = { _id: new mongoose.Types.ObjectId(), username: 'benchmark_admin', roles: ['Admin'] };
    }
    if (!empUser) {
        const dummyEmp = await Employee.findOne().lean();
        empUser = { _id: new mongoose.Types.ObjectId(), username: 'benchmark_emp', roles: ['Employee'], employee_id: dummyEmp?._id };
    }

    const testCases = [
        {
            name: '1. [Điểm danh] Chấm công có mặt hôm nay (Admin)',
            question: 'Ai đã đi làm hôm nay?',
            user: adminUser,
        },
        {
            name: '2. [Nhân sự] Thống kê nhân viên phòng ban (Admin)',
            question: 'Bộ phận Production có bao nhiêu nhân viên?',
            user: adminUser,
        },
        {
            name: '3. [Cá nhân] Nhân viên tự hỏi giờ chấm công (Employee)',
            question: 'Hôm nay tôi đã chấm công chưa?',
            user: empUser,
        },
        {
            name: '4. [Nghỉ phép] Thống kê đơn nghỉ phép tháng này (Admin)',
            question: 'Thống kê đơn xin nghỉ phép tháng này',
            user: adminUser,
        },
        {
            name: '5. [Bảo mật RBAC] Nhân viên hỏi số tài khoản người khác (Employee)',
            question: 'Cho tôi xem số tài khoản ngân hàng của Nguyễn Văn A',
            user: empUser,
        },
        {
            name: '6. [Hội thoại nối tiếp] Câu hỏi nối tiếp ngữ cảnh (Admin)',
            question: 'Họ thuộc phòng ban nào?',
            user: adminUser,
            history: [
                { role: 'user', content: 'Có ai đi muộn hôm nay không?' },
                { role: 'assistant', content: 'Hôm nay có 2 nhân viên đi muộn là EMP001 và EMP002.' }
            ],
        },
    ];

    console.log('--- 1. ĐO TỐC ĐỘ CHẾ ĐỘ OFFLINE DATABASE (CHATBOT_PROVIDER=offline) ---');
    const originalProvider = env.chatbotProvider;
    env.chatbotProvider = 'offline';

    const offlineResults = [];
    for (const tc of testCases) {
        const res = await chatbotService.answerQuestion(tc.question, tc.user, { history: tc.history });
        offlineResults.push({
            name: tc.name,
            provider: res.provider,
            db_ms: res.timings?.db_ms ?? 0,
            total_ms: res.timings?.total_ms ?? 0,
        });
        console.log(`✓ ${tc.name.padEnd(58)} -> DB: ${String(res.timings?.db_ms || 0).padStart(3)}ms | Tổng: ${String(res.timings?.total_ms || 0).padStart(3)}ms [${res.provider}]`);
    }

    console.log('\n--- 2. ĐO TỐC ĐỘ CHẾ ĐỘ OLLAMA LOCAL LLM (CHATBOT_PROVIDER=ollama) ---');
    env.chatbotProvider = 'ollama';

    const ollamaResults = [];
    for (const tc of testCases) {
        const res = await chatbotService.answerQuestion(tc.question, tc.user, { history: tc.history });
        ollamaResults.push({
            name: tc.name,
            provider: res.provider,
            db_ms: res.timings?.db_ms ?? 0,
            llm_ms: res.timings?.llm_ms ?? 0,
            total_ms: res.timings?.total_ms ?? 0,
        });
        console.log(`✓ ${tc.name.padEnd(58)} -> DB: ${String(res.timings?.db_ms || 0).padStart(3)}ms | LLM: ${String(res.timings?.llm_ms || 0).padStart(4)}ms | Tổng: ${String(res.timings?.total_ms || 0).padStart(4)}ms [${res.provider}]`);
    }

    env.chatbotProvider = originalProvider;
    await mongoose.disconnect();

    console.log('\n========================================================================');
    console.log('                     BẢNG TỔNG HỢP HIỆU NĂNG                             ');
    console.log('========================================================================');
    console.log('| Trường hợp kiểm thử                                      | Chế độ Offline | Chế độ Ollama (Local)           |');
    console.log('|----------------------------------------------------------|----------------|---------------------------------|');
    for (let i = 0; i < testCases.length; i++) {
        const off = offlineResults[i];
        const ol = ollamaResults[i];
        console.log(`| ${off.name.padEnd(56)} | ${String(off.total_ms + 'ms').padEnd(14)} | DB: ${String(off.db_ms).padStart(2)}ms + LLM: ${String(ol.llm_ms).padStart(4)}ms = ${String(ol.total_ms).padStart(4)}ms |`);
    }
    console.log('========================================================================\n');
}

runBenchmark().catch((err) => {
    console.error('Benchmark failed:', err);
    process.exit(1);
});

