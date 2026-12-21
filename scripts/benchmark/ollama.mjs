import { parseArgs } from 'node:util';
import { samplePrompt } from '../test-ollama.mjs';

const { values } = parseArgs({ options: {
    task: { type: 'string', default: 'tools' },
    preload: { type: 'boolean', default: false },
    port: { type: 'string', default: '11434' },
    concurrency: { type: 'string', default: '3' },
    rounds: { type: 'string', default: '1' },
} });

function integer(name, max) {
    const n = Number(values[name]);
    if (!Number.isInteger(n) || n < 1 || n > max) throw new Error(name + ' must be between 1 and ' + max);
    return n;
}

const host = 'http://127.0.0.1:' + integer('port', 65535);
const concurrency = integer('concurrency', 8);
const rounds = integer('rounds', 10);
const task = values.task;
if (!['tools', 'generate'].includes(task)) throw new Error('Expected --task=tools or --task=generate');
const budgetMs = task === 'tools' ? 12000 : 30000;

// Use only the local CPU model and synthetic data. Never send traffic through an HTTP proxy.
process.env.NO_PROXY = process.env.no_proxy = '127.0.0.1';
process.env.NODE_ENV = 'test';
const model = 'qwen2.5:3b';
const questions = [
    ['Tình hình quẹt thẻ của tôi tháng này ra sao?', 'my_attendance'],
    ['Tôi có bao nhiêu đơn nghỉ phép trong tháng này?', 'my_leave'],
    ['Tôi đã đăng ký tăng ca bao nhiêu giờ tháng này?', 'my_overtime'],
];

async function request(path, body) {
    const response = await fetch(host + path, {
        method: body ? 'POST' : 'GET', redirect: 'error',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
        signal: AbortSignal.timeout(body ? 90000 : 5000),
    });
    if (!response.ok) throw new Error('HTTP ' + response.status);
    return response.json();
}

async function loaded() {
    const { models } = await request('/api/ps');
    return models.some(m => m.name === model || m.model === model);
}

async function generate() {
    const data = await request('/api/generate', {
        model, prompt: samplePrompt(), stream: false,
        options: { num_gpu: 0, temperature: 0.3, repeat_penalty: 1.15 },
    });
    if (!data.done || !data.response?.trim()) throw new Error('Empty or incomplete response');
    return { loadMs: Math.round(data.load_duration / 1e6), tokens: data.eval_count };
}

async function run() {
    // Import outside the timed section. Tool selection never executes a database query.
    const { selectTools } = task === 'tools' ? await import('../../packages/backend/services/hrAgent/tools.js') : {};
    async function measure(index) {
        const start = performance.now();
        const [question, expected] = questions[index % questions.length];
        const sample = task === 'tools' ? { expected } : {};
        try {
            if (task === 'tools') {
                const tools = await selectTools(question, { host, model, timeout: budgetMs, numGpu: 0 });
                if (tools.length !== 1 || tools[0] !== expected) sample.error = 'wrong_tool';
            } else {
                Object.assign(sample, await generate());
            }
        } catch (error) {
            sample.error = error.code || error.message;
        }
        sample.ms = Math.round(performance.now() - start);
        return sample;
    }

    const phases = [];
    async function phase(name, width, count) {
        const samples = [];
        for (let i = 0; i < count; i++) {
            samples.push(...await Promise.all(Array.from({ length: width }, (_, j) => measure(i * width + j))));
        }
        const times = samples.filter(s => !s.error).map(s => s.ms).sort((a, b) => a - b);
        const percentile = p => times[Math.ceil(times.length * p) - 1] ?? null;
        phases.push({ name, concurrency: width, samples, passed: times.length,
            overBudget: samples.filter(s => s.ms > budgetMs).length,
            p50Ms: percentile(0.50), p95Ms: percentile(0.95) });
        if (times.length !== samples.length) process.exitCode = 1;
    }

    let first = await loaded() ? 'already-loaded' : 'cold';
    let preloadMs = null;
    if (values.preload && first === 'cold') {
        const start = performance.now();
        await request('/api/generate', { model, prompt: '', stream: false, options: { num_gpu: 0 } });
        preloadMs = Math.round(performance.now() - start);
        if (!await loaded()) throw new Error('Model did not load');
        first = 'preloaded';
    }
    await phase(first, 1, 1);
    if (await loaded()) {
        await phase('sequential', 1, rounds * (task === 'tools' ? questions.length : 1));
        await phase('concurrent', concurrency, rounds);
    } else {
        process.exitCode = 1;
    }
    console.log('[OLLAMA-BENCH] ' + JSON.stringify({ task, model, numGpu: 0, budgetMs, preloadMs, phases }));
}

run().catch(error => {
    console.error('Ollama benchmark failed:', error.cause?.code || error.message);
    process.exitCode = 1;
});
