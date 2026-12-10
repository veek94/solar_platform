const assert = require('node:assert/strict');
const test = require('node:test');
const { PostgresRepository, VersionConflictError } = require('../server/db/repository');

class QueryPool {
  constructor(handler) { this.handler = handler; this.calls = []; }
  async query(sql, values) { this.calls.push({ sql, values }); return this.handler(sql, values); }
}

test('repository scopes project reads, writes, and catalog reads to the installer', async () => {
  const pool = new QueryPool(async (sql) => ({ rows: sql.startsWith('SELECT') ? [{ id: 'p1', installer_id: 'i1' }] : [] }));
  const repository = new PostgresRepository({ pool, schema: 'sunwise_test' });
  await repository.getProject('i1', 'p1');
  await repository.listProjects('i1');
  await repository.listCatalog('i1', { kind: 'battery' });
  assert.match(pool.calls[0].sql, /id = \$1 AND installer_id = \$2/);
  assert.equal(pool.calls[0].values[1], 'i1');
  assert.ok(pool.calls.slice(1).every(({ sql, values }) => sql.includes('installer_id = $1') && values[0] === 'i1'));
});

test('project edit uses expected version and exposes the latest version on conflict', async () => {
  let call = 0;
  const pool = new QueryPool(async (sql) => {
    call += 1;
    if (call === 1) return { rows: [] };
    return { rows: [{ version: 7 }] };
  });
  const repository = new PostgresRepository({ pool });
  await assert.rejects(repository.updateProject('i1', 'p1', 6, { title: 'Updated' }), (error) => {
    assert.ok(error instanceof VersionConflictError);
    assert.equal(error.status, 409);
    assert.equal(error.currentVersion, 7);
    return true;
  });
  assert.match(pool.calls[0].sql, /version = \$3/);
  assert.deepEqual(pool.calls[0].values, ['p1', 'i1', 6, 'Updated']);
});

test('project update rejects unsupported fields instead of accepting client totals', async () => {
  const pool = new QueryPool(async () => ({ rows: [] }));
  const repository = new PostgresRepository({ pool });
  await assert.rejects(repository.updateProject('i1', 'p1', 1, { total_kobo: 1 }), /unsupported fields/);
  assert.equal(pool.calls.length, 0);
});

test('customer link lookup hashes the bearer token and requires active expiry', async () => {
  const pool = new QueryPool(async () => ({ rows: [] }));
  const repository = new PostgresRepository({ pool });
  await repository.findCustomerLink('customer-token-value-123');
  assert.match(pool.calls[0].sql, /token_hash = \$1 AND cl\.revoked_at IS NULL AND cl\.expires_at > now\(\)/);
  assert.equal(Buffer.isBuffer(pool.calls[0].values[0]), true);
  assert.notEqual(pool.calls[0].values[0].toString(), 'customer-token-value-123');
});
