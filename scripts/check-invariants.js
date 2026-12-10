const fs = require('node:fs/promises');
const path = require('node:path');
const { Pool } = require('pg');
const { databaseConfig } = require('../postgres-store');

function parseInvariantQueries(sql) {
  const queries = [];
  const pattern = /-- name: ([a-z0-9_-]+)\s*\n([\s\S]*?);/g;
  for (const match of sql.matchAll(pattern)) queries.push({ name: match[1], sql: match[2].trim() });
  if (!queries.length) throw new Error('No database invariants were found.');
  return queries;
}

async function assertDatabaseInvariants({ client, schema = 'public', queries }) {
  if (!/^[A-Za-z_][A-Za-z0-9_]{0,62}$/.test(schema)) throw new Error('DATABASE_SCHEMA must be a valid PostgreSQL schema name.');
  await client.query(`SET search_path TO "${schema}"`);
  for (const invariant of queries) {
    const result = await client.query(invariant.sql);
    if (result.rows.length) {
      const ids = result.rows.slice(0, 10).map((row) => row.id);
      throw new Error(`Invariant ${invariant.name} returned ${result.rows.length} row(s): ${ids.join(', ')}`);
    }
  }
}

async function main() {
  if (!process.env.DATABASE_URL) throw new Error('Set DATABASE_URL to the database to inspect.');
  const pool = new Pool(databaseConfig(process.env.DATABASE_URL, {
    production: process.env.NODE_ENV !== 'development' && process.env.NODE_ENV !== 'test',
    schema: process.env.DATABASE_SCHEMA || 'public',
    caFile: process.env.DATABASE_CA_FILE || '',
    tlsMode: process.env.DATABASE_SSL_MODE || 'verify-full'
  }));
  const client = await pool.connect();
  try {
    const sql = await fs.readFile(path.join(__dirname, 'invariants.sql'), 'utf8');
    await assertDatabaseInvariants({ client, schema: process.env.DATABASE_SCHEMA || 'public', queries: parseInvariantQueries(sql) });
    console.log('All database invariants returned zero rows.');
  } finally {
    client.release();
    await pool.end();
  }
}

module.exports = { parseInvariantQueries, assertDatabaseInvariants };

if (require.main === module) main().catch((error) => {
  console.error(error.message);
  process.exitCode = 1;
});
