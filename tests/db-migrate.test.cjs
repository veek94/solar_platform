const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const test = require('node:test');
const { runMigrations, quoteIdentifier } = require('../server/db/migrate');

class MigrationPool {
  constructor({ failOnSql = '' } = {}) {
    this.rows = [];
    this.queries = [];
    this.failOnSql = failOnSql;
    this.inTransaction = false;
  }
  async connect() { return this; }
  release() {}
  async query(sql, values = []) {
    this.queries.push({ sql, values });
    if (this.failOnSql && sql.includes(this.failOnSql)) throw new Error('simulated migration failure');
    if (sql.includes('SELECT version, name, checksum')) return { rows: [...this.rows], rowCount: this.rows.length };
    if (sql.includes('INSERT INTO') && sql.includes('sunwise_schema_migrations')) {
      this.rows.push({ version: values[0], name: values[1], checksum: values[2] });
    }
    if (sql === 'BEGIN') this.inTransaction = true;
    if (sql === 'COMMIT' || sql === 'ROLLBACK') this.inTransaction = false;
    return { rows: [], rowCount: 1 };
  }
}

async function migrationDir(t, files) {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'sunwise-migrations-'));
  t.after(() => fs.rm(dir, { recursive: true, force: true }));
  for (const [name, content] of Object.entries(files)) await fs.writeFile(path.join(dir, name), content);
  return dir;
}

test('migration runner applies numbered migrations in order and skips applied versions', async (t) => {
  const dir = await migrationDir(t, {
    '002_growth.sql': 'SELECT 2;',
    '001_init.sql': 'SELECT 1;'
  });
  const pool = new MigrationPool();
  assert.deepEqual(await runMigrations({ pool, schema: 'sunwise_test', migrationsDir: dir }), ['001_init.sql', '002_growth.sql']);
  assert.deepEqual(await runMigrations({ pool, schema: 'sunwise_test', migrationsDir: dir }), []);
  assert.deepEqual(pool.rows.map((row) => row.version), [1, 2]);
  assert.equal(pool.queries.filter((query) => query.sql === 'BEGIN').length, 2);
  assert.match(pool.queries.find((query) => query.sql.includes('SET search_path'))?.sql || '', /"sunwise_test"/);
});

test('migration runner refuses edited, already-applied migrations', async (t) => {
  const dir = await migrationDir(t, { '001_init.sql': 'SELECT 1;' });
  const pool = new MigrationPool();
  await runMigrations({ pool, migrationsDir: dir });
  await fs.writeFile(path.join(dir, '001_init.sql'), 'SELECT 2;');
  await assert.rejects(runMigrations({ pool, migrationsDir: dir }), /Applied migration 1 changed/);
});

test('failed migration rolls back and is not recorded', async (t) => {
  const dir = await migrationDir(t, { '001_init.sql': 'SELECT fail_me;' });
  const pool = new MigrationPool({ failOnSql: 'fail_me' });
  await assert.rejects(runMigrations({ pool, migrationsDir: dir }), /simulated migration failure/);
  assert.equal(pool.rows.length, 0);
  assert.ok(pool.queries.some((query) => query.sql === 'ROLLBACK'));
});

test('schema identifier validation rejects unsafe input', () => {
  assert.equal(quoteIdentifier('sunwise_prod'), '"sunwise_prod"');
  assert.throws(() => quoteIdentifier('public"; DROP SCHEMA public;--'), /valid PostgreSQL schema/);
});
