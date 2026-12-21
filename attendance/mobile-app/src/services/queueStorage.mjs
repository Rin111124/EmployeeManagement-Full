// A proxy or gateway may return HTTP 200 without a receipt from attendance.
export function requireScanReceipt(response) {
  if (response?.success !== true) throw new Error('Chưa nhận được xác nhận từ máy chủ');
  return response;
}

// Serialize local read/modify/write operations. Network calls run outside this
// lock so a new scan can be persisted during a retry.
export function createOfflineQueue({ storage, encrypt, decrypt, randomUUID }) {
  const storageKey = 'kiosk_offline_attendance_queue_v1';
  const reviewKey = storageKey + '_review';
  const lifetimeMs = 24 * 60 * 60 * 1000;
  let writes = Promise.resolve();
  let flushing;
  let sending;

  const expired = item => item.expires_at && !(Date.parse(item.expires_at) > Date.now());

  // Keep a bounded incident log without biometric, challenge or device credentials.
  // Write it first so a crash cannot erase all trace of an undeliverable scan.
  async function recordIssues(rows) {
    if (!rows.length) return;
    const stored = JSON.parse(await storage.getItem(reviewKey) || '[]');
    const log = new Map(stored.map(row => [row.key, row]));
    for (const { item, code } of rows) {
      log.set(item.idempotency_key, { key: item.idempotency_key, capturedAt: item.captured_at, code });
    }
    await storage.setItem(reviewKey, JSON.stringify([...log.values()].slice(-500)));
  }

  function change(operation) {
    const task = writes.then(async () => {
      const raw = await storage.getItem(storageKey);
      const saved = raw ? JSON.parse(raw) : [];
      // A receipt may come back just after the deadline. Wait for the request
      // before reporting that particular event as expired.
      const items = saved.filter(item => item.idempotency_key === sending || !expired(item));
      const purged = saved.length - items.length;
      if (purged) await recordIssues(saved.filter(item => !items.includes(item)).map(item => ({ item, code: 'EXPIRED' })));
      const result = await operation(items, purged);
      if (purged || result.changed) {
        if (items.length) await storage.setItem(storageKey, JSON.stringify(items));
        else await storage.removeItem(storageKey);
      }
      return result.value;
    });
    writes = task.catch(() => {});
    return task;
  }

  const snapshot = () => change(items => ({ value: items }));

  async function flush(api) {
    const items = await snapshot();
    let synced = 0;
    let failed = 0;
    let error;
    for (const item of items) {
      if (expired(item)) continue;
      sending = item.idempotency_key;
      let issue;
      try {
        const embedding = await decrypt(item.encrypted_embedding || item.embedding);
        if (expired(item)) {
          sending = undefined;
          continue;
        }
        const response = await api.recognizeAndCheck(embedding, item.device_id, {
          liveness_score: item.liveness_score,
          is_live: item.is_live,
          ai_attestation: item.ai_attestation,
          is_offline: true,
          offline_captured_at: item.captured_at,
          idempotency_key: item.idempotency_key,
        });
        requireScanReceipt(response);
      } catch (err) {
        const status = err.response?.status ?? err.status;
        const code = err.response?.data?.code || err.code;
        // Offline scans have no trusted employee identity until the server
        // matches them. Preserve FIFO for retryable errors. A terminal rejection
        // is never retried as another check-in/out.
        if ([400, 413, 422].includes(status) ||
            (status === 404 && code !== 'NO_ENROLLED_FACE' && err.response?.data?.confidence != null) ||
            code === 'AMBIGUOUS_FACE' || code === 'INVALID_OFFLINE_DATA' ||
            ['LIVENESS_FAILED', 'ACTIVE_CHALLENGE_FAILED'].includes(code)) {
          issue = code || 'HTTP_' + status;
        } else {
          error = err.message;
          break;
        }
      }
      // Persist each outcome before sending the next event. A failed storage
      // write leaves a retry with the original idempotency key.
      await change(async queue => {
        const index = queue.findIndex(row => row.idempotency_key === item.idempotency_key);
        if (index < 0) return {};
        if (issue) await recordIssues([{ item, code: issue }]);
        queue.splice(index, 1);
        return { changed: true };
      });
      sending = undefined;
      if (issue) failed++;
      else synced++;
    }
    sending = undefined;
    return { synced, failed, remaining: (await snapshot()).length, error };
  }

  return {
    async enqueue({ embedding, deviceId, livenessPayload = {}, capturedAt }) {
      if (!Array.isArray(embedding) || !embedding.length) throw new Error('Thiếu dữ liệu nhận dạng');
      const now = new Date();
      const event = {
        idempotency_key: livenessPayload.idempotency_key || randomUUID(),
        device_id: deviceId,
        encrypted_embedding: await encrypt(embedding),
        liveness_score: livenessPayload.liveness_score,
        is_live: livenessPayload.is_live,
        ai_attestation: livenessPayload.ai_attestation || null,
        captured_at: capturedAt || now.toISOString(),
        queued_at: now.toISOString(),
        expires_at: new Date(now.getTime() + lifetimeMs).toISOString(),
      };
      return change(items => {
        const duplicate = items.some(item => item.idempotency_key === event.idempotency_key);
        if (!duplicate) {
          if (items.length >= 500) throw new Error('Hàng đợi đã đầy. Kết nối mạng để đồng bộ trước khi chấm tiếp.');
          items.push(event);
        }
        return { changed: !duplicate, value: { success: true, queued: true, event } };
      });
    },
    flushQueue(api) {
      if (!flushing) flushing = flush(api).finally(() => { flushing = null; sending = undefined; });
      return flushing;
    },
    async getStatus() {
      const items = await snapshot();
      const issues = JSON.parse(await storage.getItem(reviewKey) || '[]');
      const expiring = items.filter(item => Date.parse(item.expires_at) - Date.now() < 2 * 3600000).length;
      return { waiting: items.length, expiring, issues: issues.filter(issue => !issue.reviewedAt) };
    },
    markReviewed(key) {
      return change(async () => {
        const issues = JSON.parse(await storage.getItem(reviewKey) || '[]');
        const issue = issues.find(item => item.key === key);
        if (issue) {
          issue.reviewedAt = new Date().toISOString();
          await storage.setItem(reviewKey, JSON.stringify(issues));
        }
        return { value: issues.filter(item => !item.reviewedAt) };
      });
    },
    getQueueCount: async () => (await snapshot()).length,
    getQueue: async () => Promise.all((await snapshot()).map(async item => ({
      ...item, embedding: await decrypt(item.encrypted_embedding || item.embedding),
    }))),
    purgeExpired: () => change((items, purged) => ({ value: { purged, remaining: items.length } })),
    clearQueue: () => change(items => {
      items.length = 0;
      return { changed: true };
    }),
  };
}
