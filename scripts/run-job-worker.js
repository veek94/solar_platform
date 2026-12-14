'use strict';

const { randomUUID } = require('node:crypto');
const os = require('node:os');
const { Pool } = require('pg');
const { databaseConfig } = require('../postgres-store');
const { enqueueJob, createReminderScanHandler, startWorker } = require('../server/job-queue');

async function main() {
  const databaseUrl = process.env.DATABASE_URL;
  const schema = process.env.DATABASE_SCHEMA || 'public';
  if (!databaseUrl) throw new Error('DATABASE_URL is required to run the job worker.');
  const pool = new Pool(databaseConfig(databaseUrl, {
    production: process.env.NODE_ENV === 'production',
    schema,
    caFile: process.env.DATABASE_CA_FILE || '',
    tlsMode: process.env.DATABASE_SSL_MODE || 'verify-full'
  }));
  const workerId = `${os.hostname()}:${process.pid}:${randomUUID().slice(0, 8)}`;
  const controller = new AbortController();
  const stop = () => controller.abort();
  process.once('SIGINT', stop);
  process.once('SIGTERM', stop);

  const todayInLagos = () => new Intl.DateTimeFormat('en-CA', { timeZone: 'Africa/Lagos' }).format(new Date());
  let scheduleInProgress = false;
  const scheduleDailyScan = async () => {
    if (scheduleInProgress) return;
    scheduleInProgress = true;
    try {
      const today = todayInLagos();
      await enqueueJob(pool, {
        kind: 'reminder_scan',
        payload: { today },
        dedupeKey: `reminder-scan:${today}`,
        maxAttempts: 5
      }, { schema });
    } finally {
      scheduleInProgress = false;
    }
  };

  const scheduleTimer = setInterval(() => {
    scheduleDailyScan().catch(() => console.error('Daily reminder scan could not be queued.'));
  }, 60 * 60 * 1000);
  scheduleTimer.unref?.();
  try {
    await scheduleDailyScan();
    console.log(`Sunwise job worker ${workerId} started.`);
    await startWorker(pool, {
      workerId,
      schema,
      signal: controller.signal,
      handlers: { reminder_scan: createReminderScanHandler(pool, { schema }) },
      onError: ({ code }) => console.error(`Job worker operation failed (${code}).`)
    });
  } finally {
    clearInterval(scheduleTimer);
    process.removeListener('SIGINT', stop);
    process.removeListener('SIGTERM', stop);
    await pool.end();
  }
}

main().catch(error => {
  const code = typeof error?.code === 'string' ? error.code.replace(/[^A-Za-z0-9_.:-]/g, '_').slice(0, 120) : 'worker_start_failed';
  console.error(`Sunwise job worker could not start (${code}).`);
  process.exitCode = 1;
});
