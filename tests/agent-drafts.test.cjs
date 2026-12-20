'use strict';

const assert = require('node:assert/strict');
const test = require('node:test');
const { randomUUID } = require('node:crypto');
const { confirmQuoteAgentDraft, createAgentDraft, discardAgentDraft, getAgentDraft, listAgentDrafts } = require('../server/agent-drafts');

const proposed = [
  { catalogId: 'panel-1', label: 'Panel A', qty: 2, price: 100, cost: 50, category: 'Solar panel', warrantyYears: 10 },
  { catalogId: 'battery-1', label: 'Battery B', qty: 1, price: 500, cost: 300, category: 'Battery', warrantyYears: 5 }
];

function fixture() {
  const copilot = { consentVersion: '2026-12-v1' };
  const id = randomUUID();
  assert.equal(createAgentDraft(copilot, {
    id, kind: 'quote', payload: { projectId: 'project-1', baseRevision: 4, items: proposed, total: 700 },
    sourceRefs: [{ type: 'project', id: 'project-1', quoteRevision: 4 }], createdAt: '2026-12-20T12:00:00.000Z'
  }), true);
  return { copilot, id };
}

test('agent quote drafts persist per consented installer and reject malformed or duplicate records', () => {
  const copilot = {};
  const id = randomUUID();
  const input = { id, kind: 'quote', payload: { projectId: 'project-1', baseRevision: 4, items: proposed }, createdAt: '2026-12-20T12:00:00.000Z' };
  assert.equal(createAgentDraft(copilot, input), true);
  assert.equal(createAgentDraft(copilot, input), false);
  assert.equal(createAgentDraft(copilot, { ...input, id: randomUUID(), kind: 'unknown' }), false);
  assert.equal(getAgentDraft(copilot, id).status, 'draft');
  assert.equal(listAgentDrafts(copilot).length, 1);
});

test('agent quote draft confirmation requires the exact project revision after an installer save and records only relevant edit deltas', () => {
  const { copilot, id } = fixture();
  const savedItems = [
    { ...proposed[0], qty: 3 },
    { ...proposed[1] },
    { catalogId: 'breaker-1', label: 'Breaker C', qty: 1, price: 80, cost: 40, category: 'Breaker', warrantyYears: 2 }
  ];
  assert.equal(confirmQuoteAgentDraft(copilot, id, { projectId: 'project-1', baseRevision: 4, savedRevision: 4, savedItems }).reason, 'quote_not_saved');
  assert.equal(confirmQuoteAgentDraft(copilot, id, { projectId: 'project-1', baseRevision: 4, savedRevision: 5, savedItems, hasActiveInvoice: true }).reason, 'quote_not_saved');
  const result = confirmQuoteAgentDraft(copilot, id, { projectId: 'project-1', baseRevision: 4, savedRevision: 5, savedItems, confirmedAt: '2026-12-20T12:05:00.000Z' });
  assert.equal(result.ok, true);
  assert.equal(result.draft.status, 'confirmed');
  assert.deepEqual(result.draft.editDeltas, [
    { type: 'edited_before_confirmation', catalogId: 'panel-1', fields: { qty: { proposed: 2, saved: 3 } } },
    { type: 'added_before_confirmation', catalogId: 'breaker-1', label: 'Breaker C' }
  ]);
  assert.equal(JSON.stringify(result.draft.editDeltas).includes('cost'), false, 'private purchase cost is not included in edit deltas');
  const retry = confirmQuoteAgentDraft(copilot, id, { projectId: 'project-1', baseRevision: 4, savedRevision: 5, savedItems });
  assert.equal(retry.ok, true);
  assert.equal(retry.alreadyConfirmed, true);
  assert.equal(confirmQuoteAgentDraft(copilot, id, { projectId: 'another-project', baseRevision: 4, savedRevision: 5, savedItems }).ok, false);
});

test('agent quote draft discard is a one-way transition', () => {
  const { copilot, id } = fixture();
  const discarded = discardAgentDraft(copilot, id, '2026-12-20T12:10:00.000Z');
  assert.equal(discarded.ok, true);
  assert.equal(discarded.draft.status, 'discarded');
  assert.deepEqual(discardAgentDraft(copilot, id), { ok: false, reason: 'not_open' });
  assert.equal(confirmQuoteAgentDraft(copilot, id, { projectId: 'project-1', baseRevision: 4, savedRevision: 5, savedItems: proposed }).reason, 'not_open');
});
