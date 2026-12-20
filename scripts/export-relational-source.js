'use strict';

const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');
const { PostgresStore } = require('../postgres-store');
const { loadEncryptionKey } = require('../store-crypto');

async function exportRelationalSourceSnapshot(outputArg, {
  env = process.env,
  createStore = options => new PostgresStore(options),
  writeFile = fs.writeFileSync
} = {}) {
  if (typeof outputArg !== 'string' || !outputArg.trim()) throw new Error('Choose a destination for the encrypted source snapshot.');
  if (!env.DATABASE_URL) throw new Error('DATABASE_URL is required to export the PostgreSQL workspace snapshot.');
  const key = loadEncryptionKey(env.DATA_ENCRYPTION_KEY || '');
  if (!key) throw new Error('DATA_ENCRYPTION_KEY is required to authenticate the encrypted source snapshot.');

  const outputPath = path.resolve(outputArg);
  const store = createStore({
    databaseUrl: env.DATABASE_URL,
    key,
    production: env.NODE_ENV !== 'development' && env.NODE_ENV !== 'test',
    schema: env.DATABASE_SCHEMA || 'public',
    caFile: env.DATABASE_CA_FILE || '',
    tlsMode: env.DATABASE_SSL_MODE || 'verify-full'
  });
  try {
    const payload = await store.readEncryptedSnapshot();
    const serialized = typeof payload === 'string' ? payload : payload.toString('utf8');
    const digest = crypto.createHash('sha256').update(serialized, 'utf8').digest('hex');
    writeFile(outputPath, serialized, { flag: 'wx', mode: 0o600 });
    return { outputPath, bytes: Buffer.byteLength(serialized), sha256: digest };
  } finally {
    await store.close();
  }
}

async function main(argv = process.argv.slice(2), env = process.env) {
  if (argv.length !== 1) throw new Error('Usage: npm run export:relational-source -- <new-encrypted-backup.json>');
  const result = await exportRelationalSourceSnapshot(argv[0], { env });
  process.stdout.write(`Exported encrypted PostgreSQL workspace snapshot to ${result.outputPath} (${result.bytes} bytes; SHA-256 ${result.sha256}).\n`);
  process.stdout.write('This read-only command did not export media, run migrations, or change PostgreSQL. Keep the database available for the relational preflight and media checks.\n');
  return result;
}

if (require.main === module) {
  main().catch(error => {
    process.stderr.write(`${error.message}\n`);
    process.exitCode = 1;
  });
}

module.exports = { exportRelationalSourceSnapshot, main };
