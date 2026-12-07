const { Pool } = require('pg');
const { decodeStore, encodeStore, loadEncryptionKey } = require('./store-crypto');
const { validateStore, databaseConfig } = require('./postgres-store');

async function main() {
  const oldKey = loadEncryptionKey(process.env.OLD_DATA_ENCRYPTION_KEY || '');
  const newKey = loadEncryptionKey(process.env.DATA_ENCRYPTION_KEY || '');
  if (!oldKey || !newKey) throw new Error('Set OLD_DATA_ENCRYPTION_KEY and DATA_ENCRYPTION_KEY to base64 encoding of 32 random bytes each.');
  if (oldKey.equals(newKey)) throw new Error('The new encryption key must differ from the current key.');
  if (!process.env.DATABASE_URL) throw new Error('Set DATABASE_URL to the PostgreSQL database.');

  const schema = process.env.DATABASE_SCHEMA || 'public';
  const production = process.env.NODE_ENV !== 'development' && process.env.NODE_ENV !== 'test';
  const pool = new Pool({
    ...databaseConfig(process.env.DATABASE_URL, {
      production,
      schema,
      caFile: process.env.DATABASE_CA_FILE || '',
      tlsMode: process.env.DATABASE_SSL_MODE || 'verify-full'
    }),
    max: 1
  });
  const table = `"${schema}"."sunwise_workspace_state"`;
  let client;
  try {
    client = await pool.connect();
    await client.query('BEGIN');
    const current = await client.query(`SELECT payload FROM ${table} WHERE id = 1 FOR UPDATE`);
    if (!current.rows.length) throw new Error('PostgreSQL workspace state is missing.');
    const workspace = validateStore(decodeStore(current.rows[0].payload, oldKey, { requireEncryption: true }));
    await client.query(
      `UPDATE ${table} SET payload = $1, updated_at = NOW() WHERE id = 1`,
      [encodeStore(workspace, newKey).toString('utf8')]
    );
    await client.query('COMMIT');
    console.log('PostgreSQL workspace data was re-encrypted with the new key.');
  } catch (error) {
    try { await client?.query('ROLLBACK'); } catch {}
    throw error;
  } finally {
    client?.release();
    await pool.end();
  }
}

main().catch(error => {
  console.error(error.message);
  process.exitCode = 1;
});
