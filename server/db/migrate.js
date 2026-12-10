const crypto = require('node:crypto');
const fs = require('node:fs/promises');
const path = require('node:path');

const MIGRATION_TABLE = 'sunwise_schema_migrations';

function quoteIdentifier(value) {
  if (typeof value !== 'string' || !/^[A-Za-z_][A-Za-z0-9_]{0,62}$/.test(value)) {
    throw new Error('DATABASE_SCHEMA must be a valid PostgreSQL schema name.');
  }
  return `"${value}"`;
}

async function runMigrations({ pool, schema = 'public', migrationsDir = path.join(__dirname, 'migrations') }) {
  if (!pool || typeof pool.connect !== 'function') throw new Error('A PostgreSQL pool is required.');
  const schemaIdentifier = quoteIdentifier(schema);
  const client = await pool.connect();
  const applied = [];
  try {
    await client.query('SELECT pg_advisory_lock(hashtext($1))', [`sunwise-schema:${schema}`]);
    await client.query(`CREATE SCHEMA IF NOT EXISTS ${schemaIdentifier}`);
    await client.query(`SET search_path TO ${schemaIdentifier}`);
    await client.query(`
      CREATE TABLE IF NOT EXISTS ${schemaIdentifier}."${MIGRATION_TABLE}" (
        version integer PRIMARY KEY,
        name text NOT NULL,
        checksum text NOT NULL,
        applied_at timestamptz NOT NULL DEFAULT now()
      )
    `);
    const already = await client.query(`SELECT version, name, checksum FROM ${schemaIdentifier}."${MIGRATION_TABLE}" ORDER BY version`);
    const appliedByVersion = new Map(already.rows.map((row) => [Number(row.version), row]));
    const files = (await fs.readdir(migrationsDir))
      .filter((name) => /^\d{3}_[a-z0-9_]+\.sql$/.test(name))
      .sort();
    for (const name of files) {
      const version = Number(name.slice(0, 3));
      const sql = await fs.readFile(path.join(migrationsDir, name), 'utf8');
      const checksum = crypto.createHash('sha256').update(sql).digest('hex');
      const previous = appliedByVersion.get(version);
      if (previous) {
        if (previous.name !== name || previous.checksum !== checksum) {
          throw new Error(`Applied migration ${version} changed. Add a new forward-only migration instead.`);
        }
        continue;
      }

      await client.query('BEGIN');
      try {
        await client.query(sql);
        await client.query(
          `INSERT INTO ${schemaIdentifier}."${MIGRATION_TABLE}" (version, name, checksum) VALUES ($1, $2, $3)`,
          [version, name, checksum]
        );
        await client.query('COMMIT');
        applied.push(name);
      } catch (error) {
        await client.query('ROLLBACK');
        throw error;
      }
    }
    return applied;
  } finally {
    try { await client.query('SELECT pg_advisory_unlock(hashtext($1))', [`sunwise-schema:${schema}`]); } catch {}
    client.release();
  }
}

module.exports = { runMigrations, quoteIdentifier };
