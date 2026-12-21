import { pathToFileURL } from 'node:url';

export function samplePrompt() {
    return [
        'Bạn là trợ lý nhân sự thông minh nội bộ của công ty. Tuyệt đối chỉ trả lời bằng 100% tiếng Việt tự nhiên, chuyên nghiệp và lịch sự. Dựa chính xác vào dữ liệu JSON được cung cấp, không bịa đặt thêm số liệu.',
        'Intent: attendance_stats',
        'Câu hỏi: Hôm nay có ai đi muộn không?',
        'Dữ liệu JSON: ' + JSON.stringify({
            range: { label: '29/10/2026' },
            lateEmployees: [
                {
                    employee: { employee_code: 'EMP001', full_name: 'Nguyễn Văn A', department: 'Kỹ thuật' },
                    late_minutes: 15,
                    check_in: '2026-10-29T08:45:00'
                }
            ]
        })
    ].join('\n\n');
}

async function testOllama() {
    const prompt = samplePrompt();
    console.log('Sending request to Ollama on CPU (num_gpu: 0)...');
    const start = Date.now();
    const res = await fetch('http://localhost:11434/api/generate', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
            model: 'qwen2.5:3b',
            prompt,
            stream: false,
            options: {
                num_gpu: 0,
                temperature: 0.3,
                repeat_penalty: 1.15
            }
        })
    });

    const data = await res.json();
    const elapsed = ((Date.now() - start) / 1000).toFixed(2);
    console.log('--- PHẢN HỒI TỪ OLLAMA (Local Qwen2.5-3B) ---');
    console.log(data.response);
    console.log('-------------------------------------------');
    console.log(`Thời gian xử lý: ${elapsed}s`);
    if (data.eval_count && data.eval_duration) {
        console.log(`Tốc độ tạo token: ${(data.eval_count / (data.eval_duration / 1e9)).toFixed(1)} tokens/sec`);
    }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
    testOllama().catch(console.error);
}

