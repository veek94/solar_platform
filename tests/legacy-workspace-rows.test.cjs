'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { buildLegacyWorkspaceRows } = require('../server/db/legacy-workspace-rows');
const { deterministicLegacyUuid } = require('../server/db/legacy-ids');
const { decryptField } = require('../server/security');

const installerId = '2a8db0b4-d301-41d8-a42e-cc86095c24ce';
const stamp = '2026-12-04T10:30:00.000Z';
const encryption = { fieldKeys: { 1: Buffer.alloc(32, 7) }, activeKid: 1 };

function fixture() {
  return {
    id: installerId,
    copilot: { consentVersion: '2026-12-v1', consentAt: stamp, messages: [{ role: 'user', content: 'Open this project', createdAt: stamp }] },
    workspace: {
      customCategories: ['Generator'],
      quoteDefaults: [{ catalogId: 'catalog-1', qty: 2, maxInverterKva: 5, maxSolarKw: 0 }],
      sizingParams: { batteryUsablePct: 80 },
      sizingParamsVersion: 'v2',
      catalog: [{ id: 'catalog-1' }],
      projects: [{
        id: 'project-1',
        customerAccess: { tokenHash: 'a'.repeat(64), createdAt: stamp, expiresAt: Date.parse(stamp) + 86400000, revokedAt: null },
        customerMessages: [{ from: 'Customer', message: 'Please call me', createdAt: stamp, invoiceId: 'invoice-1' }],
        installationProgress: { stage: 'Installation in progress', updatedAt: stamp },
        customerRequest: { status: 'Pending review', message: 'Change the panel option' },
        journal: [{ id: 'entry-1', stage: 'survey', note: 'Survey completed', includeInPortfolio: true, createdAt: stamp, photos: [
          { id: 'photo-1', name: 'Survey photo.webp', contentType: 'image/webp', public: true }
        ] }]
      }],
      invoices: [{
        id: 'invoice-1', projectId: 'project-1', paymentNotices: [
          { amount: 150, reference: 'BANK-REF-1', createdAt: stamp, status: 'Needs installer verification' }
        ]
      }]
    }
  };
}

test('workspace mapper preserves customer access, conversation, progress, journal and private preferences', () => {
  const source = fixture();
  const rows = buildLegacyWorkspaceRows(source, { ...encryption, catalogIds: new Map([['catalog-1', '9f37c91a-d55b-4f2b-b45f-843ba39f9659']]) });
  assert.equal(rows.customerLinks.length, 1);
  assert.equal(rows.customerLinks[0].token_hash.length, 32);
  assert.equal(rows.customerLinks[0].expires_at, new Date(Date.parse(stamp) + 86400000).toISOString());
  assert.equal(rows.messages[0].sender, 'customer');
  assert.equal(rows.messages[0].invoice_id, deterministicLegacyUuid(installerId, 'invoice', 'invoice-1'));
  assert.equal(rows.notices[0].amount_kobo, 15000);
  assert.equal(rows.notices[0].status, 'pending');
  assert.equal(rows.journalEntries[0].include_in_portfolio, true);
  assert.equal(rows.photos[0].public, true, 'explicit public photo permission survives relational backfill');
  assert.equal(rows.preferences.quote_defaults[0].catalogId, '9f37c91a-d55b-4f2b-b45f-843ba39f9659');
  assert.equal(rows.preferences.sizing_params.batteryUsablePct, 80);
  assert.equal(JSON.parse(decryptField(rows.copilotState.messages_enc, encryption.fieldKeys, `copilot_state.messages_enc:${installerId}`))[0].content, 'Open this project');
  assert.equal(decryptField(rows.journalEntries[0].note_enc, encryption.fieldKeys, `project_journal_entries.note_enc:${rows.journalEntries[0].id}`), 'Survey completed');
});

test('workspace mapper does not mutate the source and refuses lost or unsafe relationships', () => {
  const source = fixture();
  const original = structuredClone(source);
  buildLegacyWorkspaceRows(source, encryption);
  assert.deepEqual(source, original);
  source.workspace.projects[0].customerMessages[0].invoiceId = 'other-project-invoice';
  assert.throws(() => buildLegacyWorkspaceRows(source, encryption), /missing invoice/);
  const invalid = fixture();
  invalid.workspace.projects[0].customerAccess.tokenHash = 'not-a-hash';
  assert.throws(() => buildLegacyWorkspaceRows(invalid, encryption), /token hash/);
});
