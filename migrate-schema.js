const path = require('node:path');
const { Pool } = require('pg');
const { databaseConfig } = require('./postgres-store');
const { runMigrations } = require('./server/db/migrate');

async function main() {
  if (!process.env.DATABASE_URL) throw new Error('Set DATABASE_URL to the PostgreSQL database to migrate.');
  const pool = new Pool(databaseConfig(process.env.DATABASE_URL, {
    production: process.env.NODE_ENV !== 'development' && process.env.NODE_ENV !== 'test',
    schema: process.env.DATABASE_SCHEMA || 'public',
    caFile: process.env.DATABASE_CA_FILE || '',
    tlsMode: process.env.DATABASE_SSL_MODE || 'verify-full'
  }));
  try {
    const applied = await runMigrations({
      pool,
      schema: process.env.DATABASE_SCHEMA || 'public',
      migrationsDir: path.join(__dirname, 'server', 'db', 'migrations')
    });
    console.log(applied.length ? `Applied migrations: ${applied.join(', ')}` : 'Database schema is already current.');
  } finally {
    await pool.end();
  }
}

main().catch((error) => {
  console.error(error.message);
  process.exitCode = 1;
});
