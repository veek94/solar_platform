'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const { expectedMigrations, migrationDifferences, readPostgresLegacyMedia, verifyMigrationState } = require('../scripts/verify-relational-cutover');

class FakeClient {
  constructor(rows) { this.rows = rows; this.queries = []; this.released = false; }
  async query(sql) {
    this.queries.push(sql);
    if (sql.startsWith('SELECT version, name, checksum')) return { rows: this.rows };
    return { rows: [], rowCount: 1 };
  }
  release() { this.released = true; }
}

function fakePool(rows) {
  const client = new FakeClient(rows);
  return { client, pool: { async connect() { return client; } } };
}

test('migration comparison reports missing, checksum-changed, and unexpected schema versions', () => {
  const expected = [
    { version: 1, name: '001_init.sql', checksum: 'a' },
    { version: 2, name: '002_next.sql', checksum: 'b' }
  ];
  const applied = [
    { version: 1, name: '001_init.sql', checksum: 'changed' },
    { version: 3, name: '003_future.sql', checksum: 'c' }
  ];
  assert.deepEqual(migrationDifferences(expected, applied), { missing: [2], changed: [1], unexpected: [3] });
});

test('migration inspection is read-only and accepts exact current migration checksums', async () => {
  const migrationsDir = await fs.mkdtemp(path.join(os.tmpdir(), 'sunwise-migrations-'));
  try {
    await fs.writeFile(path.join(migrationsDir, '001_init.sql'), 'SELECT 1;');
    await fs.writeFile(path.join(migrationsDir, '002_next.sql'), 'SELECT 2;');
    const expected = await expectedMigrations(migrationsDir);
    const { client, pool } = fakePool(expected);
    const versions = await verifyMigrationState({ pool, schema: 'sunwise_test', migrationsDir });
    assert.deepEqual(versions, [1, 2]);
    assert.equal(client.queries[0], 'BEGIN READ ONLY');
    assert.equal(client.queries.at(-1), 'COMMIT');
    assert.equal(client.queries.some(sql => /\b(CREATE|INSERT|UPDATE|DELETE|ALTER|DROP)\b/i.test(sql)), false);
    assert.equal(client.released, true);
  } finally {
    await fs.rm(migrationsDir, { recursive: true, force: true });
  }
});

test('migration inspection refuses a database missing current migrations', async () => {
  const migrationsDir = await fs.mkdtemp(path.join(os.tmpdir(), 'sunwise-migrations-'));
  try {
    await fs.writeFile(path.join(migrationsDir, '001_init.sql'), 'SELECT 1;');
    const { client, pool } = fakePool([]);
    await assert.rejects(verifyMigrationState({ pool, schema: 'sunwise_test', migrationsDir }), /missing: 1/);
    assert.equal(client.queries.at(-1), 'ROLLBACK');
    assert.equal(client.released, true);
  } finally {
    await fs.rm(migrationsDir, { recursive: true, force: true });
  }
});

test('PostgreSQL media reader reconstructs source IDs from normalized photo mappings read-only', async () => {
  const records = [{ photoId: 'legacy-photo-id', projectId: 'legacy-project-id', payload: 'encrypted-payload' }];
  const client = new FakeClient(records);
  client.query = async function query(sql, values = []) {
    this.queries.push(sql);
    if (sql.includes('FROM "sunwise_test"."legacy_entity_ids" photo_map')) return { rows: records, rowCount: records.length };
    return { rows: [], rowCount: 1 };
  };
  const pool = { async connect() { return client; } };
  const installer = {
    id: '2a8db0b4-d301-41d8-a42e-cc86095c24ce',
    workspace: { projects: [{ id: 'legacy-project-id', journal: [{ photos: [{ id: 'legacy-photo-id' }] }] }] }
  };
  const result = await readPostgresLegacyMedia(pool, 'sunwise_test', installer);
  assert.deepEqual(result, records);
  assert.equal(client.queries[0], 'BEGIN READ ONLY');
  assert.match(client.queries[1], /legacy_entity_ids" photo_map/);
  assert.match(client.queries[1], /project_photos/);
  assert.match(client.queries[1], /sunwise_project_media/);
  assert.equal(client.queries.at(-1), 'COMMIT');
  assert.equal(client.queries.some(sql => /\b(INSERT|UPDATE|DELETE|TRUNCATE)\b/i.test(sql)), false);
  assert.equal(client.released, true);
});
