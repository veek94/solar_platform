const { Pool } = require('pg');
const { databaseConfig } = require('./postgres-store');
const { loadFieldKeys } = require('./server/security');
const { rotateEncryptedContacts } = require('./server/db/rotate-fields');

async function main() {
  const keys = loadFieldKeys(process.env.FIELD_KEYS || '');
  const activeKid = Number(process.env.FIELD_KEY_ACTIVE);
  if (!process.env.DATABASE_URL) throw new Error('Set DATABASE_URL to the PostgreSQL database to rotate.');
  const schema = process.env.DATABASE_SCHEMA || 'public';
  const pool = new Pool({
    ...databaseConfig(process.env.DATABASE_URL, {
      production: process.env.NODE_ENV !== 'development' && process.env.NODE_ENV !== 'test',
      schema,
      caFile: process.env.DATABASE_CA_FILE || '',
      tlsMode: process.env.DATABASE_SSL_MODE || 'verify-full'
    }),
    max: 1
  });
  try {
    const count = await rotateEncryptedContacts(pool, { schema, keys, activeKid, batchSize: 500 });
    console.log(`Re-encrypted ${count} customer or lead contact row(s) with field key ${activeKid}.`);
  } finally {
    await pool.end();
  }
}

main().catch((error) => {
  console.error(error.message);
  process.exitCode = 1;
});
