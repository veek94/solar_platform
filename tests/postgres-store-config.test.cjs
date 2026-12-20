const assert = require('node:assert/strict');
const { randomBytes } = require('node:crypto');
const test = require('node:test');
const { PostgresStore } = require('../postgres-store');
const { DEFAULT_PRICING } = require('../server/plan-billing');
const { decodeStore, encodeStore } = require('../store-crypto');

class ConfigPool {
  constructor(key, { snapshotPresent = true, normalizedTableAvailable = false, normalizedRowsPresent = false } = {}) {
    this.key = key;
    this.config = null;
    this.calls = [];
    this.workspacePayload = encodeStore({ installers: [], sessions: [] }, key).toString('utf8');
    this.snapshotPresent = snapshotPresent;
    this.normalizedTableAvailable = normalizedTableAvailable;
    this.normalizedRowsPresent = normalizedRowsPresent;
    this.client = {
      query: async (sql, values = []) => this.handle(sql, values),
      release: () => {}
    };
  }

  async connect() { return this.client; }
  async query(sql, values = []) { return this.handle(sql, values); }

  async handle(sql, values) {
    this.calls.push({ sql, values });
    if (/^CREATE SCHEMA|^CREATE TABLE|^CREATE INDEX/.test(sql.trim())) return { rows: [] };
    if (sql.startsWith('SELECT EXISTS (SELECT 1 FROM "billing_test"."sunwise_workspace_state"')) return { rows: [{ present: this.snapshotPresent }] };
    if (sql === 'SELECT to_regclass($1) IS NOT NULL AS available') return { rows: [{ available: this.normalizedTableAvailable }] };
    if (sql === 'SELECT EXISTS (SELECT 1 FROM "billing_test"."installers") AS present') return { rows: [{ present: this.normalizedRowsPresent }] };
    if (sql.startsWith('INSERT INTO "billing_test"."sunwise_workspace_state"')) {
      this.workspacePayload = values[0];
      this.snapshotPresent = true;
      return { rows: [] };
    }
    if (sql.includes("INSERT INTO \"billing_test\".\"config\" (key, value) VALUES ('pricing'")) {
      if (!this.config) this.config = JSON.parse(values[0]);
      return { rows: [] };
    }
    if (sql.startsWith('SELECT value FROM')) return { rows: this.config ? [{ value: this.config }] : [] };
    if (sql.startsWith('INSERT INTO "billing_test"."config"')) {
      this.config = JSON.parse(values[1]);
      return { rows: [] };
    }
    if (sql === 'BEGIN' || sql === 'COMMIT' || sql === 'ROLLBACK') return { rows: [] };
    if (sql.includes('SELECT payload FROM "billing_test"."sunwise_workspace_state"')) {
      return { rows: this.snapshotPresent ? [{ payload: this.workspacePayload }] : [] };
    }
    if (sql.includes('UPDATE "billing_test"."sunwise_workspace_state"')) {
      this.workspacePayload = values[0];
      return { rows: [] };
    }
    throw new Error(`Unexpected query: ${sql}`);
  }
}

function testStore(options) {
  const store = Object.create(PostgresStore.prototype);
  store.schema = 'billing_test';
  store.table = '"billing_test"."sunwise_workspace_state"';
  store.mediaTable = '"billing_test"."sunwise_project_media"';
  store.configTable = '"billing_test"."config"';
  store.key = randomBytes(32);
  store.configCache = new Map();
  store.pool = new ConfigPool(store.key, options);
  return store;
}

test('PostgresStore seeds default pricing once and caches it for subsequent reads', async () => {
  const store = testStore();
  assert.deepEqual(await store.getConfig('pricing'), { ...DEFAULT_PRICING });
  const selectCountAfterFirstRead = store.pool.calls.filter(({ sql }) => sql.startsWith('SELECT value FROM')).length;
  assert.deepEqual(await store.getConfig('pricing'), { ...DEFAULT_PRICING });
  assert.equal(store.pool.calls.filter(({ sql }) => sql.startsWith('SELECT value FROM')).length, selectCountAfterFirstRead);
  assert.ok(store.pool.calls.some(({ sql }) => sql.includes('CREATE TABLE IF NOT EXISTS "billing_test"."config"')));
});

test('PostgresStore updates pricing and invalidates its cache', async () => {
  const store = testStore();
  await store.getConfig('pricing');
  const pricing = { ...DEFAULT_PRICING, free_max_active_projects: 4 };
  await store.setConfig('pricing', pricing);
  assert.deepEqual(await store.getConfig('pricing'), pricing);
  assert.deepEqual(store.pool.config, pricing);
});

test('PostgresStore writes a pricing change and admin audit record in one database transaction', async () => {
  const store = testStore();
  const pricing = { ...DEFAULT_PRICING, pro_monthly_kobo: 1700000 };
  const auditRecord = { id: 'audit-1', action: 'pricing_config_changed', createdAt: '2026-12-10T12:00:00.000Z' };
  await store.setConfigWithAudit('pricing', pricing, auditRecord);
  const statements = store.pool.calls.map(({ sql }) => sql.trim());
  assert.equal(statements[statements.indexOf('BEGIN')], 'BEGIN');
  assert.equal(statements.at(-1), 'COMMIT');
  assert.ok(statements.some(sql => sql.includes('UPDATE "billing_test"."sunwise_workspace_state"')));
  assert.ok(statements.some(sql => sql.includes('INSERT INTO "billing_test"."config"')));
  const workspace = decodeStore(store.pool.workspacePayload, store.key, { requireEncryption: true });
  assert.deepEqual(workspace.platformAdminAudit, [auditRecord]);
  assert.deepEqual(store.pool.config, pricing);
});

test('PostgresStore initializes an empty snapshot only when no normalized installer rows exist', async () => {
  const store = testStore({ snapshotPresent: false, normalizedTableAvailable: true, normalizedRowsPresent: false });
  await store.initialize();
  assert.equal(store.pool.snapshotPresent, true);
  assert.ok(store.pool.calls.some(({ sql }) => sql.startsWith('INSERT INTO "billing_test"."sunwise_workspace_state"')));
});

test('PostgresStore refuses to seed an empty snapshot over existing normalized installer data', async () => {
  const store = testStore({ snapshotPresent: false, normalizedTableAvailable: true, normalizedRowsPresent: true });
  await assert.rejects(store.initialize(), /normalized installer data but no workspace snapshot; refusing to seed an empty workspace/);
  assert.equal(store.pool.snapshotPresent, false);
  assert.ok(!store.pool.calls.some(({ sql }) => sql.startsWith('INSERT INTO "billing_test"."sunwise_workspace_state"')));
});

test('PostgresStore preserves a present snapshot when normalized installer rows also exist', async () => {
  const store = testStore({ snapshotPresent: true, normalizedTableAvailable: true, normalizedRowsPresent: true });
  await store.initialize();
  assert.equal(store.pool.snapshotPresent, true);
  assert.ok(!store.pool.calls.some(({ sql }) => sql === 'SELECT to_regclass($1) IS NOT NULL AS available'));
});

test('PostgresStore exports only an authenticated encrypted snapshot without running DDL or writes', async () => {
  const store = testStore();
  const before = store.pool.workspacePayload;
  const exported = await store.readEncryptedSnapshot();
  assert.equal(exported, before);
  assert.deepEqual(decodeStore(exported, store.key, { requireEncryption: true }), { installers: [], sessions: [] });
  assert.deepEqual(store.pool.calls.map(({ sql }) => sql), ['SELECT payload FROM "billing_test"."sunwise_workspace_state" WHERE id = 1']);
});

test('PostgresStore refuses to export a missing or unauthenticatable source snapshot', async () => {
  const missing = testStore({ snapshotPresent: false });
  await assert.rejects(missing.readEncryptedSnapshot(), /workspace state is missing; refusing to export/);
  const tampered = testStore();
  tampered.pool.workspacePayload = '{"format":"sunwise-aes-256-gcm-v1","iv":"bad"}';
  await assert.rejects(tampered.readEncryptedSnapshot(), /Could not authenticate encrypted PostgreSQL workspace data/);
});
