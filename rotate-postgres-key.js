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
  const mediaTable = `"${schema}"."sunwise_project_media"`;
  let client;
  try {
    client = await pool.connect();
    await client.query('BEGIN');
    await client.query(`CREATE TABLE IF NOT EXISTS ${mediaTable} (id UUID PRIMARY KEY, installer_id UUID NOT NULL, project_id TEXT NOT NULL, payload TEXT NOT NULL, created_at TIMESTAMPTZ NOT NULL DEFAULT NOW())`);
    const current = await client.query(`SELECT payload FROM ${table} WHERE id = 1 FOR UPDATE`);
    if (!current.rows.length) throw new Error('PostgreSQL workspace state is missing.');
    const workspace = validateStore(decodeStore(current.rows[0].payload, oldKey, { requireEncryption: true }));
    await client.query(
      `UPDATE ${table} SET payload = $1, updated_at = NOW() WHERE id = 1`,
      [encodeStore(workspace, newKey).toString('utf8')]
    );
    const media = await client.query(`SELECT id, payload FROM ${mediaTable} FOR UPDATE`);
    for (const item of media.rows) {
      const record = decodeStore(item.payload, oldKey, { requireEncryption: true });
      await client.query(`UPDATE ${mediaTable} SET payload = $1 WHERE id = $2`, [encodeStore(record, newKey).toString('utf8'), item.id]);
    }
    await client.query('COMMIT');
    console.log(`PostgreSQL workspace data and ${media.rowCount} project media file(s) were re-encrypted with the new key.`);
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
