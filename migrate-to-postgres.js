const fs = require('node:fs');
const path = require('node:path');
const { decodeStore, loadEncryptionKey } = require('./store-crypto');
const { PostgresStore, validateStore } = require('./postgres-store');

async function main() {
  const [sourceArg] = process.argv.slice(2);
  if (!sourceArg || process.argv.length !== 3) {
    throw new Error('Usage: npm run migrate-to-postgres -- <store.json>');
  }
  const key = loadEncryptionKey(process.env.DATA_ENCRYPTION_KEY || '');
  if (!key) throw new Error('Set DATA_ENCRYPTION_KEY to base64 encoding of 32 random bytes.');
  if (!process.env.DATABASE_URL) throw new Error('Set DATABASE_URL to the destination PostgreSQL database.');

  const source = path.resolve(sourceArg);
  const serialized = fs.readFileSync(source, 'utf8');
  const record = JSON.parse(serialized);
  const store = record?.format === 'sunwise-aes-256-gcm-v1'
    ? decodeStore(serialized, key, { requireEncryption: true })
    : record;
  validateStore(store);

  const backend = new PostgresStore({
    databaseUrl: process.env.DATABASE_URL,
    key,
    production: process.env.NODE_ENV !== 'development' && process.env.NODE_ENV !== 'test',
    schema: process.env.DATABASE_SCHEMA || 'public',
    caFile: process.env.DATABASE_CA_FILE || '',
    tlsMode: process.env.DATABASE_SSL_MODE || 'verify-full'
  });
  try {
    await backend.seed(store);
    console.log(`Encrypted workspace snapshot copied from ${source}; the source file was left unchanged. This command does not backfill normalized relational tables or cut over application reads and writes.`);
  } finally {
    await backend.close();
  }
}

main().catch(error => {
  console.error(error.message);
  process.exitCode = 1;
});
