const assert = require('node:assert/strict');
const { randomBytes } = require('node:crypto');
const test = require('node:test');
const { Pool } = require('pg');
const { databaseConfig } = require('../postgres-store');
const { runMigrations } = require('../server/db/migrate');
const {
  enqueueJob, claimJob, completeJob, failJob, reapStaleJobs,
  scanInvoiceReminders, runOneJob
} = require('../server/job-queue');

class QueuePool {
  constructor(handler) { this.handler = handler; this.calls = []; }
  async query(sql, values = []) {
    this.calls.push({ sql, values });
    return this.handler(sql, values);
  }
}

test('queue validates schemas and payloads before writing', async () => {
  const pool = new QueuePool(async () => ({ rows: [] }));
  await assert.rejects(enqueueJob(pool, { kind: 'bad kind' }), /kind is invalid/);
  await assert.rejects(enqueueJob(pool, { kind: 'reminder_scan', payload: { data: 'x'.repeat(70_000) } }), /too large/);
  await assert.rejects(enqueueJob(pool, { kind: 'reminder_scan' }, { schema: 'public; DROP SCHEMA public' }), /valid PostgreSQL schema/);
  assert.equal(pool.calls.length, 0);
});

test('enqueue uses a unique dedupe key and returns the existing job on conflict', async () => {
  const row = { id: '12', kind: 'reminder_scan', state: 'queued', attempts: 0, max_attempts: 5, dedupe_key: 'scan:2026-12-10' };
  const pool = new QueuePool(async () => ({ rows: [row] }));
  const first = await enqueueJob(pool, { kind: 'reminder_scan', payload: { today: '2026-12-10' }, dedupeKey: row.dedupe_key });
  const second = await enqueueJob(pool, { kind: 'reminder_scan', payload: { today: '2026-12-10' }, dedupeKey: row.dedupe_key });
  assert.equal(first.id, second.id);
  assert.match(pool.calls[0].sql, /ON CONFLICT \(dedupe_key\) DO UPDATE/);
  assert.deepEqual(pool.calls[0].values.slice(0, 3), ['reminder_scan', JSON.stringify({ today: '2026-12-10' }), row.dedupe_key]);
});

test('claim is atomic, skips locked rows, and restricts kinds to registered handlers', async () => {
  const pool = new QueuePool(async () => ({ rows: [] }));
  assert.equal(await claimJob(pool, { workerId: 'worker-1', kinds: [] }), null);
  const result = await claimJob(pool, { workerId: 'worker-1', kinds: ['reminder_scan'] });
  assert.equal(result, null);
  assert.match(pool.calls[0].sql, /FOR UPDATE SKIP LOCKED/);
  assert.match(pool.calls[0].sql, /state = 'queued' AND run_at <= now\(\)/);
  assert.deepEqual(pool.calls[0].values, ['worker-1', 60_000, ['reminder_scan']]);
});

test('failed jobs get bounded exponential retry delays and only safe error codes are stored', async () => {
  const pool = new QueuePool(async () => ({ rows: [{ id: 4, state: 'queued', last_error: 'PROVIDER_422' }] }));
  const retry = await failJob(pool, {
    id: 4, workerId: 'worker-1', attempts: 2, maxAttempts: 5,
    retryBaseMs: 1000, retryMaxMs: 5000,
    error: Object.assign(new Error('secret token should not be stored'), { code: 'PROVIDER_422' })
  });
  assert.equal(retry.state, 'queued');
  assert.equal(pool.calls[0].values[1], 2000);
  assert.equal(pool.calls[0].values[2], 'PROVIDER_422');
  assert.doesNotMatch(pool.calls[0].values[2], /secret token/);
  assert.match(pool.calls[0].sql, /attempts >= max_attempts THEN 'failed' ELSE 'queued'/);
});

test('lease reaper returns exhausted jobs as failed and makes retryable jobs ready again', async () => {
  const pool = new QueuePool(async () => ({ rows: [{ state: 'queued' }, { state: 'failed' }, { state: 'queued' }] }));
  assert.deepEqual(await reapStaleJobs(pool), { requeued: 2, failed: 1 });
  assert.match(pool.calls[0].sql, /locked_at <= now\(\) - \(\$1 \* interval '1 millisecond'\)/);
  assert.match(pool.calls[0].sql, /attempts >= max_attempts THEN 'failed'/);
});

test('reminder scan queues only the latest missed unpaid-stage offset and never sends a message', async () => {
  const pool = new QueuePool(async (sql) => {
    if (sql.includes('FROM "sunwise_test"."invoice_stages"')) {
      return { rows: [{ stage_id: 'stage-1', due_date: '2026-12-07', balance_kobo: 4000, sent_offsets: [-3, 0] }] };
    }
    return { rows: [{ id: 99, kind: 'whatsapp_reminder_delivery', state: 'queued', dedupe_key: 'reminder:stage-1:3' }] };
  });
  const result = await scanInvoiceReminders(pool, { schema: 'sunwise_test', today: '2026-12-10' });
  assert.deepEqual(result, { stagesScanned: 1, remindersQueued: 1 });
  assert.equal(pool.calls.length, 2);
  assert.match(pool.calls[0].sql, /balance\.balance_kobo > 0/);
  assert.equal(pool.calls[1].values[0], 'whatsapp_reminder_delivery');
  assert.deepEqual(JSON.parse(pool.calls[1].values[1]), { stageId: 'stage-1', offsetDays: 3 });
  assert.equal(pool.calls[1].values[2], 'reminder:stage-1:3');
});

test('worker completes successful jobs and schedules retry on handler failure', async () => {
  const claimed = { id: 7, kind: 'reminder_scan', payload: { today: '2026-12-10' }, attempts: 1, max_attempts: 3 };
  let failed = false;
  const pool = new QueuePool(async sql => {
    if (sql.includes('WITH ready AS')) return { rows: [claimed] };
    if (sql.includes("SET state = 'done'")) return { rows: [{ id: 7, state: 'done' }] };
    if (sql.includes("SET state = CASE WHEN attempts")) {
      failed = true;
      return { rows: [{ id: 7, state: 'queued', last_error: 'temporary_failure' }] };
    }
    if (sql.includes('SET locked_at = now()')) return { rows: [{ id: 7 }] };
    return { rows: [] };
  });
  let calls = 0;
  const done = await runOneJob(pool, { workerId: 'worker-1', handlers: { reminder_scan: async payload => { calls += 1; assert.equal(payload.today, '2026-12-10'); } } });
  assert.deepEqual(done, { worked: true, id: 7, state: 'done' });
  const error = Object.assign(new Error('temporary'), { code: 'temporary_failure' });
  const retryPool = new QueuePool(async sql => {
    if (sql.includes('WITH ready AS')) return { rows: [claimed] };
    if (sql.includes("SET state = CASE WHEN attempts")) return { rows: [{ id: 7, state: 'queued', last_error: 'temporary_failure' }] };
    if (sql.includes('SET locked_at = now()')) return { rows: [{ id: 7 }] };
    return { rows: [] };
  });
  const retried = await runOneJob(retryPool, { workerId: 'worker-1', retryBaseMs: 1, handlers: { reminder_scan: async () => { throw error; } } });
  assert.equal(retried.state, 'queued');
  assert.equal(retried.errorCode, 'temporary_failure');
  assert.equal(failed, false);
  assert.equal(calls, 1);
});

test('PostgreSQL queue integration verifies dedupe, retry, claim, completion, and lease reaping', {
  skip: !process.env.TEST_POSTGRES_URL && 'TEST_POSTGRES_URL is not set'
}, async () => {
  const schema = `sunwise_jobs_${randomBytes(6).toString('hex')}`;
  const pool = new Pool(databaseConfig(process.env.TEST_POSTGRES_URL, { production: false, schema, caFile: '', tlsMode: 'verify-full' }));
  try {
    await runMigrations({ pool, schema });
    const first = await enqueueJob(pool, { kind: 'reminder_scan', payload: { today: '2026-12-10' }, dedupeKey: 'scan:one' }, { schema });
    const duplicate = await enqueueJob(pool, { kind: 'reminder_scan', payload: { today: '2026-12-10' }, dedupeKey: 'scan:one' }, { schema });
    assert.equal(first.id, duplicate.id);
    const claimed = await claimJob(pool, { workerId: 'integration-worker', schema, kinds: ['reminder_scan'] });
    assert.equal(claimed.id, first.id);
    const retried = await failJob(pool, { id: claimed.id, workerId: 'integration-worker', attempts: claimed.attempts, maxAttempts: claimed.max_attempts, retryBaseMs: 1, retryMaxMs: 1, error: Object.assign(new Error('retry'), { code: 'test_retry' }), schema });
    assert.equal(retried.state, 'queued');
    await pool.query(`UPDATE "${schema}"."jobs" SET run_at = now() - interval '1 second' WHERE id = $1`, [claimed.id]);
    const retriedClaim = await claimJob(pool, { workerId: 'integration-worker', schema, kinds: ['reminder_scan'] });
    assert.equal((await completeJob(pool, { id: retriedClaim.id, workerId: 'integration-worker', schema })).state, 'done');

    const stale = await enqueueJob(pool, { kind: 'reminder_scan', payload: { today: '2026-12-10' }, dedupeKey: 'scan:stale', maxAttempts: 1 }, { schema });
    const staleClaim = await claimJob(pool, { workerId: 'integration-worker', schema, kinds: ['reminder_scan'] });
    assert.equal(staleClaim.id, stale.id);
    await pool.query(`UPDATE "${schema}"."jobs" SET locked_at = now() - interval '2 hours' WHERE id = $1`, [stale.id]);
    assert.deepEqual(await reapStaleJobs(pool, { leaseMs: 1000, schema }), { requeued: 0, failed: 1 });
  } finally {
    await pool.query(`DROP SCHEMA IF EXISTS "${schema}" CASCADE`).catch(() => {});
    await pool.end();
  }
});
