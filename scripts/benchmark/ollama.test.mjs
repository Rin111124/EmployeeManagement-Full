import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { once } from 'node:events';
import { createServer } from 'node:http';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';

const cli = fileURLToPath(new URL('./ollama.mjs', import.meta.url));

async function simulate(t, args, respond) {
    const server = createServer(async (req, res) => {
        let raw = '';
        req.setEncoding('utf8');
        for await (const chunk of req) raw += chunk;
        const data = respond(req.url, raw ? JSON.parse(raw) : null);
        res.setHeader('Content-Type', 'application/json');
        res.end(JSON.stringify(data));
    });
    server.listen(0, '127.0.0.1');
    await once(server, 'listening');
    t.after(() => server.close());
    const { stdout, code = 0 } = await promisify(execFile)(process.execPath,
        [cli, '--port=' + server.address().port, ...args], { timeout: 20000 })
        .catch(error => error);
    const line = stdout.split('\n').find(row => row.startsWith('[OLLAMA-BENCH] '));
    assert.ok(line, stdout);
    return { code, ...JSON.parse(line.slice('[OLLAMA-BENCH] '.length)) };
}

const resident = { models: [{ name: 'qwen2.5:3b' }] };

test('preloading is measured separately from generation and never unloads a shared model', async t => {
    let loaded = false;
    let preloads = 0;
    const result = await simulate(t, ['--task=generate', '--preload', '--concurrency=2'], (url, body) => {
        if (url === '/api/ps') return loaded ? resident : { models: [] };
        assert.equal(url, '/api/generate');
        assert.equal(body.keep_alive, undefined);
        if (!body.prompt) {
            loaded = true;
            preloads++;
            return { done: true };
        }
        return { done: true, response: 'ok', load_duration: 3000000, eval_count: 1 };
    });
    assert.equal(result.code, 0);
    assert.equal(preloads, 1);
    assert.ok(Number.isFinite(result.preloadMs));
    assert.deepEqual(result.phases.map(p => [p.name, p.passed]),
        [['preloaded', 1], ['sequential', 1], ['concurrent', 2]]);
    assert.equal(result.phases[0].samples[0].loadMs, 3);
});

test('a wrong tool fails the run and is excluded from successful latency samples', async t => {
    const result = await simulate(t, ['--preload'], (url, body) => {
        if (url === '/api/ps') return resident;
        assert.equal(url, '/api/chat');
        assert.equal(body.messages.length, 2);
        return { message: { tool_calls: [{ function: { name: 'my_leave', arguments: {} } }] } };
    });
    assert.equal(result.code, 1);
    assert.equal(result.preloadMs, null);
    const [first, sequential, concurrent] = result.phases;
    assert.equal(first.name, 'already-loaded');
    assert.equal(first.samples[0].error, 'wrong_tool');
    assert.equal(first.p95Ms, null);
    assert.equal(sequential.passed, 1);
    assert.equal(concurrent.passed, 1);
});

test('an empty generation on cold start is a failure even with HTTP 200', async t => {
    const result = await simulate(t, ['--task=generate'], url =>
        url === '/api/ps' ? { models: [] } : { done: true, response: ' ' });
    assert.equal(result.code, 1);
    assert.equal(result.phases[0].name, 'cold');
    assert.equal(result.phases[0].passed, 0);
});
