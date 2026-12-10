const assert = require('node:assert/strict');
const { createHash } = require('node:crypto');
const test = require('node:test');
const { acceptLatestQuote, postCustomerMessage, createTransferNotice, hashPortalToken } = require('../server/commands/customer-actions');

class FakePool {
  constructor(response) { this.response = response; this.queries = []; this.transactions = []; }
  async connect() { return { query: async (sql, params = []) => {
    this.queries.push({ sql, params });
    this.transactions.push(sql);
    return this.response(sql, params);
  }, release() {} }; }
  async query(sql, params = []) { this.queries.push({ sql, params }); return this.response(sql, params); }
}

test('portal token validation hashes the opaque bearer token with SHA-256', () => {
  const token = 'c'.repeat(48);
  assert.deepEqual(hashPortalToken(token), createHash('sha256').update(token).digest());
  assert.throws(() => hashPortalToken('short'), (error) => error.status === 404);
});

test('customer messages insert into the project journal without updating project state', async () => {
  const token = 'customer_portal_token_value_1234567890';
  const pool = new FakePool(async (sql) => ({ rows: sql.startsWith('INSERT') ? [{ id: 'message-1' }] : [] }));
  const row = await postCustomerMessage(pool, token, 'Hello installer');
  assert.equal(row.id, 'message-1');
  assert.match(pool.queries[0].sql, /INSERT INTO "public"\."messages"/);
  assert.match(pool.queries[0].sql, /token_hash = \$1 AND cl\.revoked_at IS NULL AND cl\.expires_at > now\(\)/);
  assert.equal(pool.queries.some(({ sql }) => /UPDATE\s+.*projects/i.test(sql)), false);
  assert.deepEqual(pool.queries[0].params[0], hashPortalToken(token));
});

test('customer transfer notices are inserts and never record ledger payments', async () => {
  const token = 'customer_portal_token_value_1234567890';
  const pool = new FakePool(async () => ({ rows: [{ id: 'notice-1' }] }));
  await createTransferNotice(pool, token, { stageId: '00000000-0000-4000-8000-000000000001', amountKobo: 5000, reference: 'TRX-1' });
  assert.match(pool.queries[0].sql, /INSERT INTO "public"\."notices"/);
  assert.match(pool.queries[0].sql, /EXISTS\s*\(\s*SELECT 1 FROM "public"\."invoice_stages"/);
  assert.equal(pool.queries.some(({ sql }) => /payments/i.test(sql)), false);
});

test('customer action input errors are returned before any database request', async () => {
  const pool = new FakePool(async () => ({ rows: [] }));
  await assert.rejects(postCustomerMessage(pool, 'x'.repeat(32), '  '), (error) => error.status === 422);
  await assert.rejects(createTransferNotice(pool, 'x'.repeat(32), { amountKobo: 0, reference: '' }), (error) => error.status === 422);
  await assert.rejects(acceptLatestQuote(pool, 'x'.repeat(32), { schema: 'bad";--' }), /valid PostgreSQL schema/);
  assert.equal(pool.queries.length, 0);
});
