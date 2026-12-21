import test from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { createOfflineQueue, requireScanReceipt } from '../src/services/queueStorage.mjs';

function setup() {
  const items = new Map();
  const storage = {
    getItem: async key => items.get(key),
    setItem: async (key, value) => items.set(key, value),
    removeItem: async key => items.delete(key),
  };
  const queue = createOfflineQueue({
    storage, randomUUID,
    encrypt: async embedding => {
      if (embedding[0] === 0) throw new Error('Key unavailable');
      return String(embedding[0]);
    },
    decrypt: async value => [Number(value)],
  });
  const add = id => queue.enqueue({ deviceId: 'test', embedding: [id],
    livenessPayload: { idempotency_key: String(id) } });
  return { queue, add, items };
}

test('invalid receipts and temporary absence of the employee directory keep the scan for retry', async () => {
  const { add, queue } = setup();
  await add(1);
  for (const body of [null, '<html>', { success: 'false' }, { success: false }]) {
    assert.throws(() => requireScanReceipt(body), /xác nhận/);
    assert.equal((await queue.flushQueue({ recognizeAndCheck: async () => body })).remaining, 1);
  }
  const retry = await queue.flushQueue({ recognizeAndCheck: async () => {
    throw Object.assign(new Error('Directory not synced'), {
      response: { status: 404, data: { code: 'NO_ENROLLED_FACE', confidence: -1 } },
    });
  } });
  assert.equal(retry.remaining, 1);
  assert.deepEqual((await queue.getStatus()).issues, []);
  const result = await queue.flushQueue({ recognizeAndCheck: async () => ({ success: true, duplicate: true }) });
  assert.equal(result.synced, 1);
  assert.equal(result.remaining, 0);
});

test('failed upload preserves the untried tail and scans added during upload', async () => {
  const { queue, add } = setup();
  await Promise.all([add(1), add(2), add(3), add(1)]);
  assert.equal(await queue.getQueueCount(), 3);
  const result = await queue.flushQueue({
    async recognizeAndCheck([id], device, data) {
      assert.equal(device, 'test');
      assert.equal(data.idempotency_key, String(id));
      if (id === 2) {
        await add(4);
        throw new Error('Disconnected');
      }
      return { success: true };
    },
  });
  assert.equal(result.synced, 1);
  assert.equal(result.remaining, 3);
  assert.deepEqual((await queue.getQueue()).map(item => item.idempotency_key), ['2', '3', '4']);
  const retry = await queue.flushQueue({ recognizeAndCheck: async () => ({ success: true }) });
  assert.equal(retry.synced, 3);
  assert.equal(await queue.getQueueCount(), 0);
});

test('an unavailable encryption key prevents saving the scan', async () => {
  const { queue, add } = setup();
  await assert.rejects(add(0), /Key unavailable/);
  assert.equal(await queue.getQueueCount(), 0);
});

test('A terminal rejection does not stall later scans, and review metadata has no embedding', async () => {
  const { queue, add } = setup();
  await Promise.all([add(1), add(2), add(3)]);
  const attempts = [];
  const send = async ([id]) => {
    attempts.push(id);
    if (id === 1) throw Object.assign(new Error('Review required'), { response: { status: 409, data: { code: 'AMBIGUOUS_FACE' } } });
    return { success: true };
  };
  await queue.flushQueue({ recognizeAndCheck: send });
  await queue.flushQueue({ recognizeAndCheck: send });
  assert.deepEqual(attempts, [1, 2, 3]);
  const status = await queue.getStatus();
  assert.equal(status.waiting, 0);
  assert.equal(status.issues[0].code, 'AMBIGUOUS_FACE');
  assert.deepEqual(Object.keys(status.issues[0]).sort(), ['capturedAt', 'code', 'key']);
  await queue.markReviewed(status.issues[0].key);
  assert.equal((await queue.getStatus()).issues.length, 0);
});

test('Temporary conflicts retry in order, near-expiry warnings and purge leave a receipt', async () => {
  const { queue, add, items } = setup();
  await add(1);
  await add(2);
  const key = [...items.keys()][0];
  const saved = JSON.parse(items.get(key));
  saved[0].expires_at = new Date(Date.now() + 60000).toISOString();
  items.set(key, JSON.stringify(saved));
  const result = await queue.flushQueue({ recognizeAndCheck: async () => {
    throw Object.assign(new Error('Retry'), { response: { status: 409, data: { code: 'SCAN_RETRY' } } });
  } });
  assert.equal(result.remaining, 2);
  assert.equal((await queue.getStatus()).expiring, 1);
  saved[0].expires_at = '2000-01-01T00:00:00Z';
  items.set(key, JSON.stringify(saved));
  const status = await queue.getStatus();
  assert.equal(status.waiting, 1);
  assert.equal(status.issues[0].code, 'EXPIRED');
  assert.equal((await queue.getQueue())[0].idempotency_key, '2');
});

test('Each acknowledgement is saved before the next send, and expiry never races a pending receipt', async t => {
  const { queue, add, items } = setup();
  const start = Date.now();
  let time = start;
  t.mock.method(Date, 'now', () => time);
  await add(1);
  await add(2);
  await add(3);
  const key = [...items.keys()][0];
  const saved = JSON.parse(items.get(key));
  saved[0].expires_at = new Date(start + 100).toISOString();
  saved[1].expires_at = new Date(start + 100).toISOString();
  items.set(key, JSON.stringify(saved));
  const sent = [];
  const api = { async recognizeAndCheck([id]) {
    sent.push(id);
    if (id === 1) {
      time += 200;
      const current = await queue.getStatus();
      assert.deepEqual(current.issues.map(issue => issue.key), ['2']);
    } else {
      assert.deepEqual(JSON.parse(items.get(key)).map(row => row.idempotency_key), ['3']);
    }
    return { success: true };
  } };
  const [first, second] = await Promise.all([queue.flushQueue(api), queue.flushQueue(api)]);
  assert.deepEqual(first, second);
  assert.equal(first.synced, 2);
  assert.deepEqual(sent, [1, 3]);
  assert.deepEqual((await queue.getStatus()).issues.map(issue => issue.key), ['2']);
});

test('A temporary key failure preserves the queue, a corrupt entry does not block later scans', async () => {
  const { queue, add, items } = setup();
  await add(1);
  await add(2);
  let locked = true;
  const restored = createOfflineQueue({
    storage: {
      getItem: async key => items.get(key),
      setItem: async (key, value) => items.set(key, value),
      removeItem: async key => items.delete(key),
    },
    decrypt: async value => {
      if (locked) throw new Error('Key unavailable');
      if (value === '1') throw Object.assign(new Error('Damaged record'), { code: 'INVALID_OFFLINE_DATA' });
      return [Number(value)];
    },
  });
  const api = { recognizeAndCheck: async () => ({ success: true }) };
  assert.equal((await restored.flushQueue(api)).remaining, 2);
  assert.equal(await queue.getQueueCount(), 2);
  locked = false;
  assert.equal((await restored.flushQueue(api)).synced, 1);
  const status = await restored.getStatus();
  assert.equal(status.waiting, 0);
  assert.equal(status.issues[0].code, 'INVALID_OFFLINE_DATA');
});
