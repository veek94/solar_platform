'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { createCipheriv } = require('node:crypto');
const { backfillLegacyInstaller: backfillLegacyInstallerCore, expectedBackfillCounts, sourceHash, verifyLegacyBackfill } = require('../server/db/legacy-backfill');
const { encodeStore } = require('../store-crypto');

const installer = {
  id: '2a8db0b4-d301-41d8-a42e-cc86095c24ce',
  name: 'Demo installer', email: 'installer@example.test',
  createdAt: '2026-11-30T10:00:00.000Z',
  salt: 'a'.repeat(32), passwordHash: 'b'.repeat(128),
  businessProfile: { businessName: 'Demo Solar', phone: '+2348012345678', address: 'One Example Road', serviceArea: 'Lagos' },
  workspace: {
    projects: [{
      id: 'project-1', name: 'Home system', customer: 'Customer', phone: '+2348098765432', email: 'customer@example.test',
      status: 'Quote ready', created: '2026-12-01', appliances: [],
      design: { inverter: 1, battery: 5 }, items: [{ label: 'Battery', catalogId: 'catalog-1', qty: 1, price: 1000, cost: 700 }]
    }],
    catalog: [{ id: 'catalog-1', category: 'Battery', name: 'Battery', capacity: 5, unit: 'kWh', price: 1000, cost: 700 }],
    invoices: [{
      id: 'invoice-1', projectId: 'project-1', status: 'Paid', amount: 1000, paid: 1000,
      due: '2026-12-15', items: [{ label: 'Battery', catalogId: 'catalog-1', qty: 1, price: 1000, cost: 700 }],
      payments: [{ amount: 1000, method: 'manual_transfer', reference: 'TX-1', date: '2026-12-04' }]
    }]
  }
};

const encryption = { fieldKeys: { 1: Buffer.alloc(32, 7) }, activeKid: 1 };
const dataKey = Buffer.alloc(32, 11);

class FakeClient {
  constructor({ priorHash = null, failOn = '', countMismatchFor = '', financialInvariantFailure = '', storedMedia = [], currentStore = { installers: [installer], sessions: [] }, currentSnapshotPayload = null, missingSnapshot = false } = {}) {
    this.queries = [];
    this.priorHash = priorHash;
    this.failOn = failOn;
    this.markerInserted = false;
    this.released = false;
    this.insertedCounts = Object.create(null);
    this.countMismatchFor = countMismatchFor;
    this.financialInvariantFailure = financialInvariantFailure;
    this.storedMedia = structuredClone(storedMedia);
    this.currentSnapshotPayload = currentSnapshotPayload || encodeStore(currentStore, dataKey).toString('utf8');
    this.missingSnapshot = missingSnapshot;
    if (this.storedMedia.length) this.insertedCounts.sunwise_project_media = this.storedMedia.length;
  }
  async query(sql, values = []) {
    this.queries.push({ sql, values });
    if (this.failOn && sql.includes(this.failOn)) throw new Error('simulated database failure');
    if (sql.includes('sunwise_workspace_state')) return this.missingSnapshot ? { rows: [], rowCount: 0 } : { rows: [{ payload: this.currentSnapshotPayload }], rowCount: 1 };
    if (sql.includes('SELECT source_sha256')) return { rows: this.priorHash ? [{ source_sha256: this.priorHash }] : [], rowCount: this.priorHash ? 1 : 0 };
    if (sql.includes('FROM "public"."sunwise_project_media"') && sql.includes('FOR UPDATE')) return { rows: structuredClone(this.storedMedia), rowCount: this.storedMedia.length };
    if (sql.includes('FROM "public"."sunwise_project_media"') && sql.includes('id = ANY')) {
      const ids = new Set(values[1] || []);
      const rows = this.storedMedia.filter(record => ids.has(record.photoId));
      return { rows: structuredClone(rows), rowCount: rows.length };
    }
    if (sql.startsWith('SELECT (SELECT COUNT(*)::int')) {
      const rows = Object.fromEntries([...sql.matchAll(/AS "([a-z_]+)"/g)].map(([, table]) => [table, this.insertedCounts[table] || 0]));
      if (this.countMismatchFor) rows[this.countMismatchFor] = (rows[this.countMismatchFor] || 0) + 1;
      return { rows: [rows], rowCount: 1 };
    }
    const financialInvariant = sql.match(/^\/\* ([a-z-]+) \*\//)?.[1];
    if (financialInvariant && financialInvariant === this.financialInvariantFailure) return { rows: [{ id: 'synthetic-invariant-row' }], rowCount: 1 };
    if (sql.includes('SELECT EXISTS')) return { rows: [{ present: false }], rowCount: 1 };
    if (sql.includes('SELECT * FROM') && sql.includes('"installers"')) return { rows: [], rowCount: 0 };
    const insertedTable = sql.match(/INSERT INTO "[^"]+"\."([a-z_]+)"/)?.[1];
    if (insertedTable) this.insertedCounts[insertedTable] = (this.insertedCounts[insertedTable] || 0) + 1;
    if (sql.includes('INSERT INTO') && sql.includes('"legacy_entity_ids"')) return { rows: [{ canonical_id: values[3] }], rowCount: 1 };
    if (sql.includes('INSERT INTO') && sql.includes('"legacy_backfills"')) {
      this.markerInserted = true;
      this.priorHash = values[1];
    }
    if (sql.includes('RETURNING id')) return { rows: [{ id: values[0] || 'generated-id' }], rowCount: 1 };
    return { rows: [], rowCount: 1 };
  }
  release() { this.released = true; }
}

function fakePool(options) {
  const client = new FakeClient(options);
  return { client, pool: { async connect() { return client; } } };
}

async function backfillLegacyInstaller(options) {
  return backfillLegacyInstallerCore({ dataEncryptionKey: dataKey.toString('base64'), ...options });
}

function encryptedIdentityDocument(installerId, slot = 'front') {
  const iv = Buffer.alloc(12, slot === 'front' ? 3 : 4);
  const bytes = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);
  const cipher = createCipheriv('aes-256-gcm', dataKey, iv);
  cipher.setAAD(Buffer.from(`sunwise-kyc-v1:${installerId}:${slot}`, 'utf8'));
  const ciphertext = Buffer.concat([cipher.update(bytes), cipher.final()]);
  return {
    slot,
    name: `${slot}.png`,
    contentType: 'image/png',
    encrypted: { iv: iv.toString('base64'), tag: cipher.getAuthTag().toString('base64'), data: ciphertext.toString('base64') }
  };
}

function encryptedPngPayload() {
  const bytes = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);
  return require('../store-crypto').encodeStore({ contentType: 'image/png', data: bytes.toString('base64') }, dataKey).toString('utf8');
}

test('transactional backfill writes dependencies in order and records a retry receipt', async () => {
  const { client, pool } = fakePool();
  const result = await backfillLegacyInstaller({ pool, installer: structuredClone(installer), ...encryption, schema: 'sunwise_test' });
  assert.equal(result.alreadyBackfilled, false);
  assert.equal(client.markerInserted, true);
  assert.equal(client.released, true);
  assert.equal(client.queries.at(-1).sql, 'COMMIT');
  assert.ok(client.queries.some(query => query.sql.includes('sunwise_workspace_state') && query.sql.endsWith('FOR SHARE')));
  assert.ok(client.queries.some(query => query.sql.includes('LOCK TABLE "sunwise_test"."sunwise_project_media" IN SHARE MODE')));
  assert.equal(client.queries.filter(query => /^\/\* (quote-version-totals|invoice-stage-totals|paid-invoice-balances) \*\//.test(query.sql)).length, 3);
  const writes = client.queries.filter(query => query.sql.includes('INSERT INTO "sunwise_test".') && !query.sql.includes('legacy_entity_ids') && !query.sql.includes('legacy_backfills'));
  const tableOrder = writes.map(query => query.sql.match(/INSERT INTO "sunwise_test"\."([a-z_]+)"/)?.[1]).filter(Boolean);
  assert.deepEqual(tableOrder, [
    'installers', 'installer_account_state', 'customers', 'catalog_items', 'projects', 'designs', 'quotes', 'quotes',
    'quote_versions', 'quote_versions', 'quote_lines', 'quote_lines', 'invoices', 'invoice_stages', 'payments', 'installer_preferences'
  ]);
  const payloads = JSON.stringify(client.queries.map(query => query.values));
  assert.doesNotMatch(payloads, /One Example Road|\+2348012345678|\+2348098765432|customer@example\.test/);
});

test('transactional backfill inserts and reconciles installer price history after catalog items', async () => {
  const snapshot = structuredClone(installer);
  snapshot.priceHistory = [{
    catalogItemId: 'catalog-1', productKey: 'battery', region: 'NG',
    costKobo: 70_000, priceKobo: 100_000, source: 'installer',
    validFrom: '2026-12-01', recordedAt: '2026-12-04T10:00:00.000Z'
  }];
  const { client, pool } = fakePool({ currentStore: { installers: [snapshot], sessions: [] } });
  const result = await backfillLegacyInstaller({ pool, installer: snapshot, ...encryption, schema: 'sunwise_test' });
  assert.equal(result.entityCounts.priceHistory, 1);
  const inserted = client.queries.find(query => query.sql.includes('INSERT INTO "sunwise_test"."price_history"'));
  assert.ok(inserted);
  assert.equal(inserted.values[0], installer.id);
  assert.deepEqual(inserted.values.slice(2), ['battery', 'NG', 70_000, 100_000, 'installer', '2026-12-01', '2026-12-04T10:00:00.000Z']);
  const tables = client.queries.filter(query => query.sql.includes('INSERT INTO "sunwise_test".'))
    .map(query => query.sql.match(/INSERT INTO "sunwise_test"\."([a-z_]+)"/)?.[1]).filter(Boolean);
  assert.ok(tables.indexOf('catalog_items') < tables.indexOf('price_history'));
  assert.ok(client.queries.some(query => query.sql.includes('AS "price_history"')));
  assert.equal(expectedBackfillCounts({ installer: snapshot, ...encryption }).price_history, 1);
});

test('transactional backfill refuses a stale source snapshot before writing normalized rows', async () => {
  const current = structuredClone(installer);
  current.workspace.projects[0].status = 'Installation in progress';
  const { client, pool } = fakePool({ currentStore: { installers: [current], sessions: [] } });
  await assert.rejects(
    backfillLegacyInstaller({ pool, installer: structuredClone(installer), ...encryption }),
    /source backup has changed since it was taken/
  );
  assert.equal(client.markerInserted, false);
  assert.equal(client.queries.some(query => query.sql.includes('INSERT INTO')), false);
  assert.equal(client.queries.at(-1).sql, 'ROLLBACK');
  assert.equal(client.released, true);
});

test('transactional backfill refuses a missing or unauthenticated active snapshot before writing', async t => {
  await t.test('missing snapshot', async () => {
    const { client, pool } = fakePool({ missingSnapshot: true });
    await assert.rejects(backfillLegacyInstaller({ pool, installer: structuredClone(installer), ...encryption }), /active PostgreSQL workspace snapshot is missing/);
    assert.equal(client.markerInserted, false);
    assert.equal(client.queries.some(query => query.sql.includes('INSERT INTO')), false);
    assert.equal(client.queries.at(-1).sql, 'ROLLBACK');
  });
  await t.test('unauthenticated snapshot', async () => {
    const { client, pool } = fakePool({ currentSnapshotPayload: JSON.stringify({ version: 1, ciphertext: 'invalid' }) });
    await assert.rejects(backfillLegacyInstaller({ pool, installer: structuredClone(installer), ...encryption }), /could not be authenticated/);
    assert.equal(client.markerInserted, false);
    assert.equal(client.queries.some(query => query.sql.includes('INSERT INTO')), false);
    assert.equal(client.queries.at(-1).sql, 'ROLLBACK');
  });
});

test('read-only cutover verification matches the source receipt, row counts, and financial invariants', async () => {
  const snapshot = structuredClone(installer);
  const { client, pool } = fakePool();
  await backfillLegacyInstaller({ pool, installer: snapshot, ...encryption, schema: 'sunwise_test' });
  const beforeVerification = client.queries.length;
  const result = await verifyLegacyBackfill({ pool, installer: snapshot, ...encryption, schema: 'sunwise_test' });
  assert.equal(result.verified, true);
  assert.equal(result.sourceSha256, sourceHash(snapshot).toString('hex'));
  assert.deepEqual(result.entityCounts, expectedBackfillCounts({ installer: snapshot, ...encryption }));
  const verificationQueries = client.queries.slice(beforeVerification);
  assert.equal(verificationQueries[0].sql, 'BEGIN READ ONLY');
  assert.ok(verificationQueries.some(query => query.sql.includes('SELECT source_sha256 FROM "sunwise_test"."legacy_backfills"')));
  assert.ok(verificationQueries.some(query => query.sql.includes('AS "legacy_entity_ids"')));
  assert.equal(verificationQueries.at(-1).sql, 'COMMIT');
  assert.equal(verificationQueries.some(query => /\b(INSERT|UPDATE|DELETE|TRUNCATE)\b/i.test(query.sql)), false);
  assert.equal(client.released, true);
});

test('read-only cutover verification rejects a changed source snapshot', async () => {
  const original = structuredClone(installer);
  const { client, pool } = fakePool();
  await backfillLegacyInstaller({ pool, installer: original, ...encryption });
  const changed = structuredClone(original);
  changed.businessProfile.businessName = 'Changed Solar';
  await assert.rejects(
    verifyLegacyBackfill({ pool, installer: changed, ...encryption }),
    /receipt does not match this source snapshot/
  );
  assert.equal(client.queries.at(-1).sql, 'ROLLBACK');
});

test('read-only cutover verification detects normalized rows changed after backfill', async () => {
  const snapshot = structuredClone(installer);
  const { client, pool } = fakePool();
  await backfillLegacyInstaller({ pool, installer: snapshot, ...encryption });
  client.countMismatchFor = 'projects';
  await assert.rejects(
    verifyLegacyBackfill({ pool, installer: snapshot, ...encryption }),
    /row-count reconciliation failed for: projects/
  );
  assert.equal(client.queries.at(-1).sql, 'ROLLBACK');
});

test('PostgreSQL media backfill preserves active snapshot media and creates a normalized copy', async () => {
  const snapshot = structuredClone(installer);
  const photoId = '4a8db0b4-d301-41d8-a42e-cc86095c24ce';
  const payload = encryptedPngPayload();
  snapshot.workspace.projects[0].journal = [{
    id: 'journal-entry-1', stage: 'Installation complete', note: 'System installed and checked.',
    createdAt: '2026-12-02T10:00:00.000Z', photos: [{ id: photoId, name: 'Installed system.png', contentType: 'image/png' }]
  }];
  const { client, pool } = fakePool({
    storedMedia: [{ photoId, projectId: 'project-1', payload }],
    currentStore: { installers: [snapshot], sessions: [] }
  });
  const result = await backfillLegacyInstaller({
    pool, installer: snapshot, ...encryption, dataEncryptionKey: dataKey.toString('base64'), mediaInPostgres: true,
    mediaRecords: [{ photoId, projectId: 'project-1', payload }]
  });
  assert.equal(result.entityCounts.photos, 1);
  assert.equal(client.insertedCounts.sunwise_project_media, 2);
  assert.equal(client.storedMedia.length, 1);
  assert.equal(client.storedMedia[0].photoId, photoId);
  assert.equal(client.storedMedia[0].projectId, 'project-1');
  assert.equal(client.queries.filter(query => query.sql.includes('INSERT INTO "public"."sunwise_project_media"')).length, 1);
  assert.equal(client.queries.some(query => query.sql.startsWith('UPDATE') && query.sql.includes('"sunwise_project_media"')), false);
  assert.ok(client.queries.some(query => query.sql === 'COMMIT'));
  const verified = await verifyLegacyBackfill({
    pool, installer: snapshot, ...encryption, dataEncryptionKey: dataKey.toString('base64'),
    mediaRecords: [{ photoId, projectId: 'project-1', payload }], requireSourceMediaCopies: true
  });
  assert.equal(verified.verified, true);
  assert.equal(verified.entityCounts.sunwise_project_media, 2);
  client.storedMedia = [];
  await assert.rejects(verifyLegacyBackfill({
    pool, installer: snapshot, ...encryption, dataEncryptionKey: dataKey.toString('base64'),
    mediaRecords: [{ photoId, projectId: 'project-1', payload }], requireSourceMediaCopies: true
  }), /Legacy media copies are missing/);
});

test('transactional backfill preserves and reconciles installer sessions by hash', async () => {
  const session = { hash: 'c'.repeat(64), installerId: installer.id, expires: Date.now() + 60_000 };
  const { client, pool } = fakePool({ currentStore: { installers: [installer], sessions: [session] } });
  const result = await backfillLegacyInstaller({ pool, installer: structuredClone(installer), sessions: [session], ...encryption });
  assert.equal(result.entityCounts.sessions, 1);
  const insert = client.queries.find(query => query.sql.includes('INSERT INTO "public"."sessions"'));
  assert.ok(insert);
  assert.deepEqual(insert.values[0], Buffer.from(session.hash, 'hex'));
  assert.equal(insert.values[1], installer.id);
  assert.ok(client.queries.some(query => query.sql.includes('AS "sessions"')));
  assert.doesNotMatch(JSON.stringify(client.queries.map(query => query.values)), /raw-session-token/);

  const changed = structuredClone(session);
  changed.expires += 1;
  const changedDigest = sourceHash(installer, [], [changed]);
  const originalDigest = sourceHash(installer, [], [session]);
  assert.notDeepEqual(changedDigest, originalDigest);
});

test('transactional backfill omits expired sessions and reconciles only active sessions', async () => {
  const now = Date.now();
  const sessions = [
    { hash: 'd'.repeat(64), installerId: installer.id, expires: now - 1 },
    { hash: 'e'.repeat(64), installerId: installer.id, expires: now + 60_000 }
  ];
  const { client, pool } = fakePool({ currentStore: { installers: [installer], sessions } });
  const result = await backfillLegacyInstaller({ pool, installer: structuredClone(installer), sessions, ...encryption });
  assert.equal(result.entityCounts.sessions, 1);
  const inserts = client.queries.filter(query => query.sql.includes('INSERT INTO "public"."sessions"'));
  assert.equal(inserts.length, 1);
  assert.deepEqual(inserts[0].values[0], Buffer.from('e'.repeat(64), 'hex'));
  assert.ok(client.queries.some(query => query.sql.includes('AS "sessions"')));
});

test('transactional backfill writes and reconciles authenticated KYC state', async () => {
  const snapshot = structuredClone(installer);
  snapshot.kyc = {
    status: 'Pending verification', documentType: 'National ID (NIN)', submittedAt: '2026-12-03T10:00:00.000Z',
    documents: [encryptedIdentityDocument(snapshot.id)]
  };
  const { client, pool } = fakePool({ currentStore: { installers: [snapshot], sessions: [] } });
  const result = await backfillLegacyInstaller({
    pool, installer: snapshot, ...encryption, schema: 'sunwise_test', dataEncryptionKey: dataKey.toString('base64')
  });
  assert.equal(result.entityCounts.identitySubmissions, 1);
  assert.ok(client.queries.some(query => query.sql.includes('INSERT INTO "sunwise_test"."installer_identity_submissions"')));
  assert.ok(client.queries.some(query => query.sql.startsWith('SELECT (SELECT COUNT(*)::int') && query.sql.includes('installer_identity_submissions')));
  assert.doesNotMatch(JSON.stringify(client.queries.map(query => query.values)), /front\.png/);

  const { client: rejectedClient, pool: rejectedPool } = fakePool();
  await assert.rejects(backfillLegacyInstaller({
    pool: rejectedPool, installer: snapshot, ...encryption, dataEncryptionKey: Buffer.alloc(32, 12).toString('base64')
  }), /not safe to map \(identity_document_verification_failed\)/);
  assert.equal(rejectedClient.queries.length, 0);
});

test('identical prior backfill is skipped while changed source snapshots are refused', async () => {
  const snapshot = structuredClone(installer);
  const { pool: replayPool, client: replayClient } = fakePool({ priorHash: sourceHash(snapshot) });
  const replay = await backfillLegacyInstaller({ pool: replayPool, installer: snapshot, ...encryption });
  assert.equal(replay.alreadyBackfilled, true);
  assert.equal(replayClient.markerInserted, false);
  assert.equal(replayClient.queries.filter(query => query.sql.includes('INSERT INTO')).length, 0);

  const { pool: changedPool, client: changedClient } = fakePool({ priorHash: sourceHash({ changed: true }) });
  await assert.rejects(backfillLegacyInstaller({ pool: changedPool, installer: snapshot, ...encryption }), /different snapshot/);
  assert.ok(changedClient.queries.some(query => query.sql === 'ROLLBACK'));
  assert.equal(changedClient.released, true);
});

test('backfill rolls back on an unexpected row collision or query failure', async () => {
  const { pool, client } = fakePool({ failOn: '"quote_versions"' });
  await assert.rejects(backfillLegacyInstaller({ pool, installer: structuredClone(installer), ...encryption }), /simulated database failure/);
  assert.ok(client.queries.some(query => query.sql === 'ROLLBACK'));
  assert.equal(client.markerInserted, false);
  assert.equal(client.released, true);
});

test('backfill rolls back when relational row counts do not match the source mapping', async () => {
  const { pool, client } = fakePool({ countMismatchFor: 'projects' });
  await assert.rejects(
    backfillLegacyInstaller({ pool, installer: structuredClone(installer), ...encryption }),
    /row-count reconciliation failed for: projects/
  );
  assert.ok(client.queries.some(query => query.sql === 'ROLLBACK'));
  assert.equal(client.markerInserted, false);
  assert.equal(client.released, true);
});

test('backfill rolls back when persisted quote or invoice totals violate financial invariants', async () => {
  const { pool, client } = fakePool({ financialInvariantFailure: 'invoice-stage-totals' });
  await assert.rejects(
    backfillLegacyInstaller({ pool, installer: structuredClone(installer), ...encryption }),
    /financial invariant: invoice-stage-totals/
  );
  assert.ok(client.queries.some(query => query.sql === 'ROLLBACK'));
  assert.equal(client.markerInserted, false);
  assert.equal(client.released, true);
});

test('source snapshot hash ignores object key insertion order', () => {
  assert.deepEqual(sourceHash({ b: 2, a: { y: 1, x: 0 } }), sourceHash({ a: { x: 0, y: 1 }, b: 2 }));
});
