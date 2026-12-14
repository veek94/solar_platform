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

test('project appliance reads are tenant-scoped and keep survey order', async () => {
  const pool = new QueryPool(async () => ({ rows: [{ position: 0 }, { position: 1 }] }));
  const repository = new PostgresRepository({ pool, schema: 'sunwise_test' });
  const rows = await repository.listProjectAppliances('installer-1', 'project-1');
  assert.equal(rows.length, 2);
  assert.match(pool.calls[0].sql, /JOIN "sunwise_test"\."projects" p ON p\.id = a\.project_id/);
  assert.match(pool.calls[0].sql, /p\.id = \$1 AND p\.installer_id = \$2/);
  assert.match(pool.calls[0].sql, /ORDER BY a\.position, a\.id/);
  assert.deepEqual(pool.calls[0].values, ['project-1', 'installer-1']);
});

class ApplianceTransactionPool {
  constructor({ project = { id: 'project-1', version: 3 }, currentVersion = null, failInsertAt = null } = {}) {
    this.project = project;
    this.currentVersion = currentVersion ?? project?.version;
    this.failInsertAt = failInsertAt;
    this.calls = [];
    this.released = false;
  }
  async query() { throw new Error('Transaction client should be used for appliance replacement.'); }
  async connect() {
    return {
      query: async (sql, values = []) => {
        this.calls.push({ sql, values });
        if (sql.includes('UPDATE') && sql.includes('project_appliances') === false && sql.includes('RETURNING id, version')) {
          const matchesVersion = this.project && this.project.version === values[2];
          return { rows: matchesVersion ? [{ id: this.project.id, version: this.project.version + 1 }] : [] };
        }
        if (sql.includes('SELECT version FROM')) return { rows: this.project ? [{ version: this.currentVersion }] : [] };
        if (sql.includes('INSERT INTO') && sql.includes('project_appliances')) {
          if (values[1] === this.failInsertAt) throw new Error('simulated appliance insert failure');
          return { rows: [{ position: values[1], name: values[2] }] };
        }
        return { rows: [] };
      },
      release: () => { this.released = true; }
    };
  }
}

const sampleAppliances = [
  { name: 'Freezer', category: 'Appliance', qty: 1, watts: 240, hoursPerDay: 8, hoursInWindow: 4, isMotor: true, surgeMult: 3 },
  { name: 'LED lamp', category: 'Lighting', qty: 2, watts: 10, hoursPerDay: 6, hoursInWindow: 3 }
];

test('replaceProjectAppliances checks tenant and version, then writes rows in order transactionally', async () => {
  const pool = new ApplianceTransactionPool();
  const repository = new PostgresRepository({ pool, schema: 'sunwise_test' });
  const result = await repository.replaceProjectAppliances('installer-1', 'project-1', 3, sampleAppliances);
  const inserts = pool.calls.filter(({ sql }) => sql.includes('INSERT INTO') && sql.includes('project_appliances'));
  assert.equal(result.projectVersion, 4);
  assert.deepEqual(result.appliances.map((row) => row.position), [0, 1]);
  assert.deepEqual(inserts.map(({ values }) => values.slice(1, 4)), [[0, 'Freezer', 'Appliance'], [1, 'LED lamp', 'Lighting']]);
  assert.match(pool.calls.find(({ sql }) => sql.includes('RETURNING id, version')).sql, /id = \$1 AND installer_id = \$2 AND version = \$3/);
  assert.ok(pool.calls[0].sql === 'BEGIN');
  assert.ok(pool.calls.some(({ sql }) => sql === 'COMMIT'));
  assert.equal(pool.released, true);
});

test('replaceProjectAppliances rejects stale edits without deleting current rows', async () => {
  const pool = new ApplianceTransactionPool({ project: { id: 'project-1', version: 8 } });
  const repository = new PostgresRepository({ pool });
  await assert.rejects(repository.replaceProjectAppliances('installer-1', 'project-1', 3, sampleAppliances), (error) => {
    assert.ok(error instanceof VersionConflictError);
    assert.equal(error.currentVersion, 8);
    return true;
  });
  assert.ok(pool.calls.some(({ sql }) => sql === 'ROLLBACK'));
  assert.equal(pool.calls.some(({ sql }) => sql.includes('DELETE FROM') && sql.includes('project_appliances')), false);
  assert.equal(pool.released, true);
});

test('replaceProjectAppliances returns null for an unknown or other tenant project', async () => {
  const pool = new ApplianceTransactionPool({ project: null });
  const repository = new PostgresRepository({ pool });
  assert.equal(await repository.replaceProjectAppliances('installer-2', 'project-1', 3, []), null);
  assert.ok(pool.calls.some(({ sql }) => sql === 'ROLLBACK'));
  assert.equal(pool.released, true);
});

test('replaceProjectAppliances rolls back the entire replacement if a row insert fails', async () => {
  const pool = new ApplianceTransactionPool({ failInsertAt: 1 });
  const repository = new PostgresRepository({ pool });
  await assert.rejects(repository.replaceProjectAppliances('installer-1', 'project-1', 3, sampleAppliances), /simulated appliance insert failure/);
  assert.ok(pool.calls.some(({ sql }) => sql === 'ROLLBACK'));
  assert.equal(pool.calls.some(({ sql }) => sql === 'COMMIT'), false);
  assert.equal(pool.released, true);
});

test('replaceProjectAppliances validates every survey row before opening a transaction', async () => {
  let connected = false;
  const repository = new PostgresRepository({ pool: { query: async () => ({}), connect: async () => { connected = true; } } });
  await assert.rejects(repository.replaceProjectAppliances('installer-1', 'project-1', 3, [
    { ...sampleAppliances[0], isMotor: true, surgeMult: null }
  ]), /surge multiplier/);
  await assert.rejects(repository.replaceProjectAppliances('installer-1', 'project-1', 3, [
    { ...sampleAppliances[0], position: 10 }
  ]), /unsupported fields/);
  assert.equal(connected, false);
});
