'use strict';

const os = require('node:os');
const { randomUUID } = require('node:crypto');
const { nextReminderOffset, REMINDER_OFFSETS_DAYS } = require('../shared/utils');

const MAX_PAYLOAD_BYTES = 64 * 1024;
const JOB_STATES = new Set(['queued', 'running', 'done', 'failed']);

function jobsTable(schema = 'public') {
  if (typeof schema !== 'string' || !/^[A-Za-z_][A-Za-z0-9_]{0,62}$/.test(schema)) {
    throw new Error('DATABASE_SCHEMA must be a valid PostgreSQL schema name.');
  }
  return `"${schema}"."jobs"`;
}

function validateJobInput({ kind, payload = {}, dedupeKey = null, runAt = null, maxAttempts = 5 } = {}) {
  if (typeof kind !== 'string' || !/^[a-z][a-z0-9_.-]{0,79}$/.test(kind)) throw new Error('Job kind is invalid.');
  if (!payload || typeof payload !== 'object' || Array.isArray(payload)) throw new Error('Job payload must be an object.');
  let payloadJson;
  try { payloadJson = JSON.stringify(payload); } catch { throw new Error('Job payload must be JSON serializable.'); }
  if (Buffer.byteLength(payloadJson, 'utf8') > MAX_PAYLOAD_BYTES) throw new Error('Job payload is too large.');
  if (dedupeKey != null && (typeof dedupeKey !== 'string' || !dedupeKey.trim() || dedupeKey.length > 240)) {
    throw new Error('Job deduplication key is invalid.');
  }
  let scheduledAt = null;
  if (runAt != null) {
    const parsed = new Date(runAt);
    if (!Number.isFinite(parsed.getTime())) throw new Error('Job schedule time is invalid.');
    scheduledAt = parsed.toISOString();
  }
  if (!Number.isInteger(maxAttempts) || maxAttempts < 1 || maxAttempts > 20) throw new Error('Job max attempts must be between 1 and 20.');
  return { kind, payloadJson, dedupeKey: dedupeKey?.trim() || null, scheduledAt, maxAttempts };
}

function validateLease(leaseMs) {
  if (!Number.isInteger(leaseMs) || leaseMs < 1000 || leaseMs > 60 * 60 * 1000) throw new Error('Job lease must be between 1 second and 1 hour.');
  return leaseMs;
}

function validateWorkerId(workerId) {
  if (typeof workerId !== 'string' || !/^[A-Za-z0-9_.:-]{1,120}$/.test(workerId)) throw new Error('Worker ID is invalid.');
  return workerId;
}

async function enqueueJob(pool, input, { schema = 'public' } = {}) {
  if (!pool || typeof pool.query !== 'function') throw new Error('A PostgreSQL pool is required.');
  const table = jobsTable(schema);
  const job = validateJobInput(input);
  const result = await pool.query(
    `INSERT INTO ${table} (kind, payload, dedupe_key, run_at, max_attempts)
     VALUES ($1, $2::jsonb, $3, COALESCE($4::timestamptz, now()), $5)
     ON CONFLICT (dedupe_key) DO UPDATE SET dedupe_key = EXCLUDED.dedupe_key
     RETURNING id, kind, payload, state, run_at, attempts, max_attempts, dedupe_key`,
    [job.kind, job.payloadJson, job.dedupeKey, job.scheduledAt, job.maxAttempts]
  );
  if (!result.rows?.[0]) throw new Error('The job could not be queued.');
  return result.rows[0];
}

async function claimJob(pool, { workerId, leaseMs = 60_000, kinds = null, schema = 'public' } = {}) {
  const table = jobsTable(schema), safeWorkerId = validateWorkerId(workerId);
  validateLease(leaseMs);
  if (kinds != null && (!Array.isArray(kinds) || kinds.some(kind => typeof kind !== 'string' || !/^[a-z][a-z0-9_.-]{0,79}$/.test(kind)))) {
    throw new Error('Worker job kinds are invalid.');
  }
  if (kinds && kinds.length === 0) return null;
  const result = await pool.query(
    `WITH ready AS (
       SELECT id FROM ${table}
       WHERE state = 'queued' AND run_at <= now()
         AND ($3::text[] IS NULL OR kind = ANY($3::text[]))
       ORDER BY run_at, id
       FOR UPDATE SKIP LOCKED
       LIMIT 1
     )
     UPDATE ${table} AS job
     SET state = 'running', attempts = job.attempts + 1, locked_at = now(), locked_by = $1
     FROM ready
     WHERE job.id = ready.id
     RETURNING job.id, job.kind, job.payload, job.state, job.run_at,
               job.attempts, job.max_attempts, job.dedupe_key, job.locked_at, job.locked_by`,
    [safeWorkerId, leaseMs, kinds]
  );
  return result.rows?.[0] || null;
}

function safeErrorCode(error) {
  const candidate = typeof error?.code === 'string' ? error.code : typeof error?.name === 'string' ? error.name : 'job_handler_failed';
  return candidate.replace(/[^A-Za-z0-9_.:-]/g, '_').slice(0, 120) || 'job_handler_failed';
}

async function completeJob(pool, { id, workerId, schema = 'public' } = {}) {
  const table = jobsTable(schema), safeWorkerId = validateWorkerId(workerId);
  if (!Number.isSafeInteger(Number(id)) || Number(id) < 1) throw new Error('Job ID is invalid.');
  const result = await pool.query(
    `UPDATE ${table} SET state = 'done', locked_at = NULL, locked_by = NULL, last_error = NULL
     WHERE id = $1 AND state = 'running' AND locked_by = $2 RETURNING id, state`,
    [Number(id), safeWorkerId]
  );
  if (!result.rows?.[0]) {
    const error = new Error('The job lease was lost before completion.');
    error.code = 'job_lease_lost';
    throw error;
  }
  return result.rows[0];
}

async function failJob(pool, { id, workerId, attempts, maxAttempts, error, retryBaseMs = 1000, retryMaxMs = 60_000, schema = 'public' } = {}) {
  const table = jobsTable(schema), safeWorkerId = validateWorkerId(workerId);
  if (!Number.isSafeInteger(Number(id)) || Number(id) < 1) throw new Error('Job ID is invalid.');
  if (!Number.isInteger(attempts) || attempts < 1 || !Number.isInteger(maxAttempts) || maxAttempts < 1 || attempts > maxAttempts) throw new Error('Job retry state is invalid.');
  if (!Number.isInteger(retryBaseMs) || retryBaseMs < 1 || !Number.isInteger(retryMaxMs) || retryMaxMs < retryBaseMs || retryMaxMs > 24 * 60 * 60 * 1000) throw new Error('Job retry delay is invalid.');
  const delayMs = Math.min(retryMaxMs, retryBaseMs * (2 ** Math.min(attempts - 1, 20)));
  const code = safeErrorCode(error);
  const result = await pool.query(
    `UPDATE ${table}
     SET state = CASE WHEN attempts >= max_attempts THEN 'failed' ELSE 'queued' END,
         run_at = CASE WHEN attempts >= max_attempts THEN run_at ELSE now() + ($2 * interval '1 millisecond') END,
         last_error = $3, locked_at = NULL, locked_by = NULL
     WHERE id = $1 AND state = 'running' AND locked_by = $4
     RETURNING id, state, run_at, attempts, max_attempts, last_error`,
    [Number(id), delayMs, code, safeWorkerId]
  );
  if (!result.rows?.[0]) {
    const leaseError = new Error('The job lease was lost before retry scheduling.');
    leaseError.code = 'job_lease_lost';
    throw leaseError;
  }
  return result.rows[0];
}

async function extendJobLease(pool, { id, workerId, leaseMs = 60_000, schema = 'public' } = {}) {
  const table = jobsTable(schema), safeWorkerId = validateWorkerId(workerId);
  validateLease(leaseMs);
  const result = await pool.query(
    `UPDATE ${table} SET locked_at = now()
     WHERE id = $1 AND state = 'running' AND locked_by = $2 AND locked_at > now() - ($3 * interval '1 millisecond')
     RETURNING id`,
    [Number(id), safeWorkerId, leaseMs]
  );
  return !!result.rows?.[0];
}

async function reapStaleJobs(pool, { leaseMs = 60_000, schema = 'public' } = {}) {
  const table = jobsTable(schema);
  validateLease(leaseMs);
  const result = await pool.query(
    `UPDATE ${table}
     SET state = CASE WHEN attempts >= max_attempts THEN 'failed' ELSE 'queued' END,
         run_at = CASE WHEN attempts >= max_attempts THEN run_at ELSE now() END,
         last_error = 'worker_lease_expired', locked_at = NULL, locked_by = NULL
     WHERE state = 'running' AND locked_at <= now() - ($1 * interval '1 millisecond')
     RETURNING state`,
    [leaseMs]
  );
  const rows = result.rows || [];
  return { requeued: rows.filter(row => row.state === 'queued').length, failed: rows.filter(row => row.state === 'failed').length };
}

async function scanInvoiceReminders(pool, { schema = 'public', today, offsets = REMINDER_OFFSETS_DAYS } = {}) {
  jobsTable(schema);
  if (typeof today !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(today) || !Number.isFinite(Date.parse(`${today}T00:00:00Z`)) || new Date(`${today}T00:00:00Z`).toISOString().slice(0, 10) !== today) {
    throw new Error('Reminder scan date must be a valid YYYY-MM-DD date.');
  }
  if (!Array.isArray(offsets) || offsets.length > 20 || offsets.some(value => !Number.isInteger(value) || Math.abs(value) > 365)) throw new Error('Reminder offsets are invalid.');
  const schemaName = schema;
  const invoiceStages = `"${schemaName}"."invoice_stages"`;
  const balances = `"${schemaName}"."stage_balances"`;
  const sentTable = `"${schemaName}"."reminders_sent"`;
  const result = await pool.query(
    `SELECT stage.id AS stage_id, stage.due_date::text AS due_date,
            balance.balance_kobo, array_remove(array_agg(sent.offset_days), NULL) AS sent_offsets
     FROM ${invoiceStages} AS stage
     JOIN ${balances} AS balance ON balance.stage_id = stage.id
     LEFT JOIN ${sentTable} AS sent ON sent.stage_id = stage.id
     WHERE balance.balance_kobo > 0
     GROUP BY stage.id, stage.due_date, balance.balance_kobo`,
    []
  );
  const queued = [];
  for (const stage of result.rows || []) {
    const offsetDays = nextReminderOffset({ dueDate: stage.due_date, today, sentOffsets: stage.sent_offsets || [], balanceKobo: Number(stage.balance_kobo), offsets });
    if (offsetDays == null) continue;
    queued.push(await enqueueJob(pool, {
      kind: 'whatsapp_reminder_delivery',
      payload: { stageId: stage.stage_id, offsetDays },
      dedupeKey: `reminder:${stage.stage_id}:${offsetDays}`,
      maxAttempts: 5
    }, { schema: schemaName }));
  }
  return { stagesScanned: result.rows?.length || 0, remindersQueued: queued.length };
}

async function runOneJob(pool, { workerId, handlers, leaseMs = 60_000, retryBaseMs = 1000, retryMaxMs = 60_000, schema = 'public' } = {}) {
  if (!handlers || typeof handlers !== 'object' || Array.isArray(handlers)) throw new Error('Worker handlers must be an object.');
  const kinds = Object.keys(handlers);
  const job = await claimJob(pool, { workerId, leaseMs, kinds, schema });
  if (!job) return { worked: false };
  const handler = handlers[job.kind];
  const heartbeatMs = Math.max(1000, Math.floor(leaseMs / 3));
  let leaseLost = false;
  const heartbeat = setInterval(() => {
    extendJobLease(pool, { id: job.id, workerId, leaseMs, schema }).then(alive => { if (!alive) leaseLost = true; }).catch(() => { leaseLost = true; });
  }, heartbeatMs);
  heartbeat.unref?.();
  try {
    if (typeof handler !== 'function') throw Object.assign(new Error('No handler is registered for this job.'), { code: 'job_handler_missing' });
    await handler(job.payload, job);
    if (leaseLost) return { worked: true, id: job.id, state: 'lease_lost' };
    const completed = await completeJob(pool, { id: job.id, workerId, schema });
    return { worked: true, id: job.id, state: completed.state };
  } catch (error) {
    if (leaseLost || error?.code === 'job_lease_lost') return { worked: true, id: job.id, state: 'lease_lost' };
    const updated = await failJob(pool, {
      id: job.id, workerId, attempts: Number(job.attempts), maxAttempts: Number(job.max_attempts), error,
      retryBaseMs, retryMaxMs, schema
    });
    return { worked: true, id: job.id, state: updated.state, errorCode: updated.last_error };
  } finally {
    clearInterval(heartbeat);
  }
}

function createReminderScanHandler(pool, { schema = 'public' } = {}) {
  return async payload => scanInvoiceReminders(pool, { schema, today: payload?.today });
}

function defaultWorkerId() {
  return `${os.hostname()}:${process.pid}:${randomUUID().slice(0, 8)}`;
}

async function startWorker(pool, { handlers, workerId = defaultWorkerId(), leaseMs = 60_000, pollIntervalMs = 1000, reapIntervalMs = 30_000, retryBaseMs = 1000, retryMaxMs = 60_000, schema = 'public', signal, onError = () => {} } = {}) {
  if (!Number.isInteger(pollIntervalMs) || pollIntervalMs < 100 || pollIntervalMs > 60_000) throw new Error('Worker poll interval is invalid.');
  if (!Number.isInteger(reapIntervalMs) || reapIntervalMs < 1000 || reapIntervalMs > 10 * 60_000) throw new Error('Worker reaper interval is invalid.');
  let nextReap = 0;
  while (!signal?.aborted) {
    try {
      if (Date.now() >= nextReap) {
        await reapStaleJobs(pool, { leaseMs, schema });
        nextReap = Date.now() + reapIntervalMs;
      }
      const result = await runOneJob(pool, { handlers, workerId, leaseMs, retryBaseMs, retryMaxMs, schema });
      if (result.worked) continue;
    } catch (error) {
      try { onError({ code: safeErrorCode(error) }); } catch {}
    }
    await new Promise(resolve => setTimeout(resolve, pollIntervalMs));
  }
}

module.exports = {
  jobsTable, validateJobInput, enqueueJob, claimJob, completeJob, failJob,
  extendJobLease, reapStaleJobs, scanInvoiceReminders, createReminderScanHandler,
  defaultWorkerId, runOneJob, startWorker, JOB_STATES
};
