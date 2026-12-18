'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { analyzeLegacyBackfill } = require('../server/db/legacy-backfill-preflight');
const { encodeStore, loadEncryptionKey } = require('../store-crypto');
const { readSource, readPostgresSourceMedia } = require('../scripts/preflight-relational-backfill');

function fixture() {
  return {
    sessions: [],
    installers: [{
      id: '2a8db0b4-d301-41d8-a42e-cc86095c24ce', name: 'Demo installer', email: 'installer@example.test',
      createdAt: '2026-11-30T10:00:00.000Z',
      salt: 'a'.repeat(32), passwordHash: 'b'.repeat(128),
      workspace: {
        projects: [{
          id: 'prj-1', name: 'Demo project', customer: 'Demo customer', status: 'Quote ready',
          appliances: [], items: [{ label: 'Example inverter', qty: 1, price: 1000, cost: 800 }]
        }],
        catalog: [{ id: 'eq-1', category: 'Inverter', name: 'Example inverter', price: 1000, cost: 800 }],
        invoices: [{
          id: 'inv-1', projectId: 'prj-1', status: 'Paid', amount: 300, paid: 300, due: '2026-12-15',
          items: [{ label: 'Example inverter', qty: 1, price: 300, cost: 240 }],
          payments: [{ amount: 300, method: 'manual_transfer', reference: 'TX-1', date: '2026-12-04' }]
        }]
      }
    }]
  };
}

test('relational backfill preflight counts safe legacy entities without exposing their values', () => {
  const report = analyzeLegacyBackfill(fixture());
  assert.equal(report.readyForMapping, true);
  assert.deepEqual(report.counts, { installers: 1, accountStates: 1, identitySubmissions: 0, sessions: 0, projects: 1, appliances: 0, catalogItems: 1, priceHistory: 0, quotes: 2, quoteVersions: 2, quoteLines: 1, invoices: 1, invoiceLines: 1, payments: 1, messages: 0, notices: 0, customerLinks: 0, designs: 0, journalEntries: 0, photos: 0 });
  assert.deepEqual(report.blockers, []);
  assert.doesNotMatch(JSON.stringify(report), /installer@example|Demo customer|Example inverter|TX-1/);
});

test('preflight validates and counts normalized catalog price history without exposing values', () => {
  const store = fixture();
  store.installers[0].priceHistory = [{
    catalogItemId: 'eq-1', productKey: 'example inverter', region: 'NG',
    costKobo: 80_000, priceKobo: 100_000, source: 'installer',
    validFrom: '2026-12-01', recordedAt: '2026-12-04T10:00:00.000Z'
  }];
  const valid = analyzeLegacyBackfill(store);
  assert.equal(valid.readyForMapping, true);
  assert.equal(valid.counts.priceHistory, 1);
  assert.doesNotMatch(JSON.stringify(valid), /example inverter|100000/);

  store.installers[0].priceHistory[0].catalogItemId = 'removed-inventory-item';
  const removedItem = analyzeLegacyBackfill(store);
  assert.equal(removedItem.readyForMapping, true, 'historical records remain tenant-scoped when an inventory item is deleted');
  store.installers[0].priceHistory[0].productKey = '';
  const invalid = analyzeLegacyBackfill(store);
  assert.equal(invalid.readyForMapping, false);
  assert.ok(invalid.blockers.some(item => item.entity === 'price_history' && item.code === 'invalid_price_history_row'));
});

test('preflight blocks unreferenced invoices, unmapped statuses, and paid totals without ledger entries', () => {
  const store = fixture();
  const workspace = store.installers[0].workspace;
  workspace.projects[0].status = 'Unknown status from legacy data';
  workspace.invoices[0].projectId = 'missing-project';
  workspace.invoices[0].payments = [];
  const report = analyzeLegacyBackfill(store);
  assert.equal(report.readyForMapping, false);
  assert.ok(report.blockers.some(item => item.entity === 'project' && item.code === 'unmapped_status'));
  assert.ok(report.blockers.some(item => item.entity === 'invoice' && item.code === 'missing_project'));
  assert.ok(report.blockers.some(item => item.entity === 'invoice' && item.code === 'paid_without_ledger_entries'));
});

test('preflight blocks localized payment dates instead of guessing a ledger timestamp', () => {
  const store = fixture();
  store.installers[0].workspace.invoices[0].payments[0].date = '4 Dec';
  const report = analyzeLegacyBackfill(store);
  assert.equal(report.readyForMapping, false);
  assert.ok(report.blockers.some(item => item.entity === 'payment' && item.code === 'ambiguous_payment_date'));
});

test('preflight blocks ambiguous payment methods and invoice line totals that do not reconcile', () => {
  const store = fixture();
  const invoice = store.installers[0].workspace.invoices[0];
  delete invoice.payments[0].method;
  invoice.items[0].price = 299;
  const report = analyzeLegacyBackfill(store);
  assert.ok(report.blockers.some(item => item.entity === 'payment' && item.code === 'ambiguous_payment_method'));
  assert.ok(report.blockers.some(item => item.entity === 'invoice' && item.code === 'invoice_line_total_mismatch'));
});

test('preflight refuses unsafe prices and appliance records without printing personal or source values', () => {
  const store = fixture();
  const workspace = store.installers[0].workspace;
  workspace.catalog[0].price = -987654321;
  workspace.projects[0].appliances.push({ name: 'Secret customer appliance', qty: 0, watts: -10 });
  const report = analyzeLegacyBackfill(store);
  assert.equal(report.readyForMapping, false);
  assert.ok(report.blockers.some(item => item.entity === 'catalog_item' && item.code === 'invalid_price'));
  assert.ok(report.blockers.some(item => item.entity === 'appliance' && item.code === 'invalid_survey_item'));
  assert.doesNotMatch(JSON.stringify(report), /Secret customer appliance|987654321/);
});

test('preflight rejects missing or duplicate installer identity records', () => {
  const store = fixture();
  store.installers.push({ ...store.installers[0], email: 'INSTALLER@example.test' });
  const report = analyzeLegacyBackfill(store);
  assert.equal(report.readyForMapping, false);
  assert.ok(report.blockers.some(item => item.entity === 'installer' && item.code === 'duplicate_id'));
  assert.ok(report.blockers.some(item => item.entity === 'installer' && item.code === 'duplicate_email'));
});

test('preflight validates and counts installer sessions without revealing token hashes', () => {
  const store = fixture();
  store.sessions = [{ hash: 'a'.repeat(64), installerId: store.installers[0].id, expires: 1_900_000_000_000 }];
  const valid = analyzeLegacyBackfill(store);
  assert.equal(valid.readyForMapping, true);
  assert.equal(valid.counts.sessions, 1);
  assert.doesNotMatch(JSON.stringify(valid), /a{20}/);

  store.sessions.push({ hash: 'a'.repeat(64), installerId: store.installers[0].id, expires: 1_900_000_000_001 });
  store.sessions.push({ hash: 'b'.repeat(64), installerId: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', expires: 1_900_000_000_000 });
  store.sessions.push({ hash: 'bad', installerId: store.installers[0].id, expires: 1_900_000_000_000 });
  const invalid = analyzeLegacyBackfill(store);
  assert.equal(invalid.readyForMapping, false);
  assert.ok(invalid.blockers.some(item => item.code === 'duplicate_session_hash'));
  assert.ok(invalid.blockers.some(item => item.code === 'missing_session_installer'));
  assert.ok(invalid.blockers.some(item => item.code === 'invalid_session'));
  assert.doesNotMatch(JSON.stringify(invalid), /a{20}|b{20}/);
});

test('preflight excludes expired sessions from the backfill count', () => {
  const store = fixture();
  store.sessions = [
    { hash: 'a'.repeat(64), installerId: store.installers[0].id, expires: 1_899_999_999_999 },
    { hash: 'b'.repeat(64), installerId: store.installers[0].id, expires: 1_900_000_000_001 }
  ];
  const report = analyzeLegacyBackfill(store, { now: 1_900_000_000_000 });
  assert.equal(report.readyForMapping, true);
  assert.equal(report.counts.sessions, 1);
});

test('preflight blocks absent installer timestamps and malformed private account state without exposing values', () => {
  const store = fixture();
  delete store.installers[0].createdAt;
  store.installers[0].contactVerificationChallenges = { email: { target: 'private@example.test', code: '735193' } };
  store.installers[0].kyc = {
    status: 'Pending verification', documentType: 'National ID (NIN)', submittedAt: '2026-12-01T10:00:00.000Z',
    documents: [{ slot: 'front', name: 'secret-name.png', contentType: 'image/png', encrypted: { iv: 'bad', tag: 'bad', data: 'private-id-payload' } }]
  };
  const report = analyzeLegacyBackfill(store);
  assert.equal(report.readyForMapping, false);
  assert.ok(report.blockers.some(item => item.entity === 'installer' && item.code === 'missing_created_at'));
  assert.ok(report.blockers.some(item => item.entity === 'identity_submission' && item.code === 'invalid_identity_document'));
  assert.doesNotMatch(JSON.stringify(report), /private@example\.test|735193|secret-name\.png|private-id-payload/);
});

test('preflight requires the data key and authenticates KYC document ciphertext before mapping', () => {
  const store = fixture();
  store.installers[0].kyc = {
    status: 'Pending verification', documentType: 'National ID (NIN)', submittedAt: '2026-12-01T10:00:00.000Z',
    documents: [{
      slot: 'front', name: 'identity.png', contentType: 'image/png',
      encrypted: { iv: Buffer.alloc(12).toString('base64'), tag: Buffer.alloc(16).toString('base64'), data: Buffer.from('ciphertext').toString('base64') }
    }]
  };
  const missingKey = analyzeLegacyBackfill(store);
  assert.ok(missingKey.blockers.some(item => item.code === 'identity_document_key_required'));

  const invalidCiphertext = analyzeLegacyBackfill(store, { dataEncryptionKey: Buffer.alloc(32, 9).toString('base64') });
  assert.ok(invalidCiphertext.blockers.some(item => item.code === 'identity_document_verification_failed'));
  assert.doesNotMatch(JSON.stringify(invalidCiphertext), /identity\.png|ciphertext/);

  store.installers[0].kyc.documents[0].encrypted.data = 'A'.repeat(5_600_004);
  const oversized = analyzeLegacyBackfill(store, { dataEncryptionKey: Buffer.alloc(32, 9).toString('base64') });
  assert.ok(oversized.blockers.some(item => item.code === 'invalid_identity_document'));
});

test('preflight requires invoice revision chains to preserve payment history without ambiguity', () => {
  const store = fixture();
  const workspace = store.installers[0].workspace;
  const original = workspace.invoices[0];
  original.status = 'Revised';
  original.replacedBy = 'inv-2';
  original.paid = 100;
  original.payments[0].amount = 100;
  const replacement = {
    ...original,
    id: 'inv-2', revision: 2, replaces: original.id, replacedBy: null,
    status: 'Part paid', amount: 400, paid: 300,
    items: [{ label: 'Revised inverter', qty: 1, price: 400, cost: 250 }],
    payments: [...original.payments, { amount: 200, method: 'manual_transfer', reference: 'TX-2', date: '2026-12-05' }]
  };
  workspace.invoices.push(replacement);
  let report = analyzeLegacyBackfill(store);
  assert.equal(report.readyForMapping, true);

  replacement.payments = [{ amount: 300, method: 'manual_transfer', reference: 'TX-3', date: '2026-12-06' }];
  report = analyzeLegacyBackfill(store);
  assert.ok(report.blockers.some(item => item.entity === 'invoice' && item.code === 'revision_payment_history_not_carried_forward'));
});

test('preflight blocks pending invoice revisions and malformed stored revision metadata', () => {
  const store = fixture();
  const invoice = store.installers[0].workspace.invoices[0];
  invoice.pendingRevision = { amount: 300 };
  invoice.revision = 0;
  const report = analyzeLegacyBackfill(store);
  assert.ok(report.blockers.some(item => item.entity === 'invoice' && item.code === 'pending_revision_not_migratable'));
  assert.ok(report.blockers.some(item => item.entity === 'invoice' && item.code === 'invalid_revision_number'));
});

test('preflight verifies all saved project quotation revisions reconcile', () => {
  const store = fixture();
  const project = store.installers[0].workspace.projects[0];
  project.quoteRevision = 2;
  project.revisions = [{
    revision: 1,
    items: [{ label: 'Earlier inverter', qty: 1, price: 800, cost: 600 }],
    total: 800,
    savedAt: '2026-12-03T10:00:00.000Z'
  }];
  let report = analyzeLegacyBackfill(store);
  assert.equal(report.readyForMapping, true);
  assert.equal(report.counts.quoteVersions, 3);
  assert.equal(report.counts.quoteLines, 2);
  assert.equal(report.counts.invoiceLines, 1);
  project.revisions[0].total = 799;
  report = analyzeLegacyBackfill(store);
  assert.ok(report.blockers.some(item => item.code === 'quote_revision_total_mismatch'));
});

test('preflight blocks broken credentials, stale verified contacts, and missing catalog references', () => {
  const store = fixture();
  const installer = store.installers[0];
  installer.passwordHash = 'not-a-scrypt-hash';
  installer.contactVerification = {
    email: { address: 'old@example.test', verifiedAt: '2026-12-01T10:00:00.000Z' },
    phone: { number: '+2348000000000', verifiedAt: '2026-12-01T10:00:00.000Z' }
  };
  installer.businessProfile = { phone: '+2348111111111' };
  installer.workspace.projects[0].items[0].catalogId = 'missing-item';
  installer.workspace.invoices[0].items[0].catalogId = 'missing-item';
  const report = analyzeLegacyBackfill(store);
  assert.ok(report.blockers.some(item => item.code === 'invalid_password_credential'));
  assert.ok(report.blockers.some(item => item.code === 'email_verification_target_mismatch'));
  assert.ok(report.blockers.some(item => item.code === 'phone_verification_target_mismatch'));
  assert.ok(report.blockers.some(item => item.entity === 'quote_line' && item.code === 'missing_catalog_item'));
  assert.ok(report.blockers.some(item => item.entity === 'invoice_line' && item.code === 'missing_catalog_item'));
  assert.doesNotMatch(JSON.stringify(report), /old@example|missing-item|not-a-scrypt/);
});

test('preflight refuses password KDF formats that the relational login can not verify', () => {
  const store = fixture();
  store.installers[0].passwordKdf = { algorithm: 'scrypt', cost: 77777, blockSize: 8, parallelization: 1, keyLength: 64 };
  const report = analyzeLegacyBackfill(store);
  assert.ok(report.blockers.some(item => item.entity === 'installer' && item.code === 'invalid_password_credential'));
});

test('preflight catches invalid core-row dates, warranties, aggregate surveys, and contacts before mapping', () => {
  const store = fixture();
  const installer = store.installers[0];
  installer.workspace.catalog[0].warrantyYears = 'unknown';
  installer.workspace.projects[0].createdAt = 'last week';
  installer.workspace.projects[0].phone = 'x'.repeat(41);
  installer.workspace.projects[0].surveyMode = 'aggregate';
  installer.workspace.projects[0].aggregateLoad = { dailyEnergyKwh: 'unknown', peakLoadKw: -2 };
  const report = analyzeLegacyBackfill(store);
  assert.equal(report.readyForMapping, false);
  assert.ok(report.blockers.some(item => item.entity === 'catalog_item' && item.code === 'invalid_warranty'));
  assert.ok(report.blockers.some(item => item.entity === 'project' && item.code === 'invalid_created_at'));
  assert.ok(report.blockers.some(item => item.entity === 'customer' && item.code === 'invalid_contact'));
  assert.ok(report.blockers.some(item => item.entity === 'project' && item.code === 'invalid_aggregate_survey'));
  assert.doesNotMatch(JSON.stringify(report), /last week|unknown|x{20}/);
});

test('preflight blocks inconsistent invoice stages, repeated payment references, and revision cycles', () => {
  const store = fixture();
  const workspace = store.installers[0].workspace;
  const invoice = workspace.invoices[0];
  invoice.status = 'Part paid';
  invoice.payments.push({ amount: 300, method: 'manual_transfer', reference: 'TX-1', date: '2026-12-04' });
  invoice.replaces = 'inv-1';
  invoice.replacedBy = 'inv-1';
  const report = analyzeLegacyBackfill(store);
  assert.ok(report.blockers.some(item => item.code === 'status_payment_mismatch'));
  assert.ok(report.blockers.some(item => item.code === 'duplicate_reference'));
  assert.ok(report.blockers.some(item => item.code === 'revision_cycle'));
});

test('preflight refuses journal photos whose encrypted source media has not been verified', () => {
  const store = fixture();
  store.installers[0].workspace.projects[0].journal = [{
    id: 'entry-1', stage: 'survey', note: 'Survey complete', createdAt: '2026-12-04T10:00:00.000Z',
    photos: [{ id: 'bfe9291c-740b-44a4-a5a2-e9edaf5c64f7', contentType: 'image/jpeg' }]
  }];
  const report = analyzeLegacyBackfill(store);
  assert.equal(report.readyForMapping, false);
  assert.ok(report.blockers.some(item => item.entity === 'photo' && item.code === 'journal_photo_media_source_unverified'));
  const missing = analyzeLegacyBackfill(store, { availableMediaIds: new Set() });
  assert.ok(missing.blockers.some(item => item.code === 'journal_photo_media_missing'));
  const available = analyzeLegacyBackfill(store, { availableMediaIds: new Set(['bfe9291c-740b-44a4-a5a2-e9edaf5c64f7']) });
  assert.equal(available.readyForMapping, true);
  assert.equal(available.counts.photos, 1);
});

test('preflight source reader decodes encrypted snapshots and preserves the source file', () => {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'sunwise-backfill-preflight-'));
  const file = path.join(directory, 'store.json');
  const keyText = Buffer.alloc(32, 7).toString('base64');
  const serialized = encodeStore(fixture(), loadEncryptionKey(keyText)).toString('utf8');
  fs.writeFileSync(file, serialized);
  try {
    const before = fs.readFileSync(file, 'utf8');
    const store = readSource(file, keyText);
    const report = analyzeLegacyBackfill(store);
    assert.equal(report.readyForMapping, true);
    assert.equal(fs.readFileSync(file, 'utf8'), before);
  } finally {
    fs.rmSync(directory, { recursive: true, force: true });
  }
});

test('PostgreSQL media preflight is read-only and validates all referenced encrypted photos', async () => {
  const store = fixture();
  const installer = store.installers[0];
  const photoId = 'bfe9291c-740b-44a4-a5a2-e9edaf5c64f7';
  installer.workspace.projects[0].journal = [{
    id: 'entry-1', stage: 'survey', note: 'Survey complete', createdAt: '2026-12-04T10:00:00.000Z',
    photos: [{ id: photoId, contentType: 'image/png' }]
  }];
  const keyText = Buffer.alloc(32, 7).toString('base64');
  const payload = encodeStore({ contentType: 'image/png', data: Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]).toString('base64') }, loadEncryptionKey(keyText)).toString('utf8');
  const queries = [];
  let released = false;
  const pool = { async connect() { return {
    async query(sql, values) {
      queries.push({ sql, values });
      if (sql.startsWith('SELECT')) return { rows: [{ photoId, projectId: 'prj-1', payload }], rowCount: 1 };
      return { rows: [], rowCount: 0 };
    },
    release() { released = true; }
  }; } };

  const records = await readPostgresSourceMedia(pool, 'public', installer, keyText);
  assert.deepEqual(records.map(record => [record.photoId, record.projectId]), [[photoId, 'prj-1']]);
  assert.equal(queries[0].sql, 'BEGIN READ ONLY');
  assert.match(queries[1].sql, /WHERE installer_id = \$1$/);
  assert.deepEqual(queries[1].values, [installer.id]);
  assert.equal(queries.at(-1).sql, 'COMMIT');
  assert.equal(released, true);
});

test('PostgreSQL media preflight rejects missing, unreferenced, or wrongly mapped photos', async () => {
  const store = fixture();
  const installer = store.installers[0];
  const photoId = 'bfe9291c-740b-44a4-a5a2-e9edaf5c64f7';
  installer.workspace.projects[0].journal = [{
    id: 'entry-1', stage: 'survey', note: 'Survey complete', createdAt: '2026-12-04T10:00:00.000Z',
    photos: [{ id: photoId, contentType: 'image/png' }]
  }];
  const cases = [
    { rows: [], message: /referenced PostgreSQL project photo is missing/ },
    { rows: [{ photoId: 'a1e9291c-740b-44a4-a5a2-e9edaf5c64f7', projectId: 'prj-1', payload: 'unused' }], message: /does not match the source snapshot/ },
    { rows: [{ photoId, projectId: 'another-project', payload: 'unused' }], message: /does not match the source snapshot/ }
  ];
  for (const scenario of cases) {
    const queries = [];
    const pool = { async connect() { return {
      async query(sql) {
        queries.push(sql);
        if (sql.startsWith('SELECT')) return { rows: scenario.rows, rowCount: scenario.rows.length };
        return { rows: [], rowCount: 0 };
      },
      release() {}
    }; } };
    await assert.rejects(readPostgresSourceMedia(pool, 'public', installer, ''), scenario.message);
    assert.equal(queries.at(-1), 'ROLLBACK');
  }
});
