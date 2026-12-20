'use strict';

const MAX_DRAFTS_PER_INSTALLER = 100;
const DRAFT_KINDS = new Set(['survey', 'quote', 'message', 'payment_match']);

function isRecord(value) { return !!value && typeof value === 'object' && !Array.isArray(value); }

function createAgentDraft(copilot, { id, kind, payload, sourceRefs = [], createdAt = new Date().toISOString() } = {}) {
  if (!isRecord(copilot) || typeof id !== 'string' || !/^[0-9a-f-]{36}$/i.test(id)
    || !DRAFT_KINDS.has(kind) || !isRecord(payload) || !Array.isArray(sourceRefs)
    || typeof createdAt !== 'string' || !Number.isFinite(Date.parse(createdAt))) return false;
  let serialized;
  try { serialized = JSON.stringify(payload); } catch { return false; }
  if (!serialized || Buffer.byteLength(serialized, 'utf8') > 128_000) return false;
  copilot.agentDrafts = Array.isArray(copilot.agentDrafts) ? copilot.agentDrafts : [];
  if (copilot.agentDrafts.some(draft => draft?.id === id)) return false;
  if (copilot.agentDrafts.length >= MAX_DRAFTS_PER_INSTALLER) {
    const removable = copilot.agentDrafts.findIndex(draft => draft?.status !== 'draft');
    if (removable < 0) return false;
    copilot.agentDrafts.splice(removable, 1);
  }
  copilot.agentDrafts.push({ id, kind, payload: JSON.parse(serialized), sourceRefs: sourceRefs.slice(0, 20), status: 'draft', createdAt, confirmedAt: null, editDeltas: [] });
  return true;
}

function listAgentDrafts(copilot) {
  return (Array.isArray(copilot?.agentDrafts) ? copilot.agentDrafts : []).filter(isRecord);
}

function getAgentDraft(copilot, id) {
  return listAgentDrafts(copilot).find(draft => draft.id === id) || null;
}

function quoteEditDeltas(proposedItems, confirmedItems) {
  const keyFor = (item, index) => typeof item?.catalogId === 'string' && item.catalogId
    ? `catalog:${item.catalogId}` : `line:${String(item?.label || '').trim().toLowerCase()}:${index}`;
  const proposed = new Map((Array.isArray(proposedItems) ? proposedItems : []).map((item, index) => [keyFor(item, index), item]));
  const confirmed = new Map((Array.isArray(confirmedItems) ? confirmedItems : []).map((item, index) => [keyFor(item, index), item]));
  const deltas = [];
  for (const [key, item] of proposed) {
    const saved = confirmed.get(key);
    if (!saved) {
      deltas.push({ type: 'removed_from_saved_quote', catalogId: item.catalogId || null, label: String(item.label || '').slice(0, 120) });
      continue;
    }
    const changed = {};
    for (const field of ['qty', 'price', 'warrantyYears', 'category', 'label']) {
      const before = item[field] ?? null, after = saved[field] ?? null;
      if (before !== after) changed[field] = { proposed: before, saved: after };
    }
    if (Object.keys(changed).length) deltas.push({ type: 'edited_before_confirmation', catalogId: item.catalogId || null, fields: changed });
    confirmed.delete(key);
  }
  for (const item of confirmed.values()) deltas.push({ type: 'added_before_confirmation', catalogId: item.catalogId || null, label: String(item.label || '').slice(0, 120) });
  return deltas.slice(0, 120);
}

function confirmQuoteAgentDraft(copilot, id, { projectId, baseRevision, savedRevision, savedItems, hasActiveInvoice = false, confirmedAt = new Date().toISOString() } = {}) {
  const draft = getAgentDraft(copilot, id);
  if (!draft || draft.kind !== 'quote' || !isRecord(draft.payload)) return { ok: false, reason: 'not_found' };
  if (draft.status === 'confirmed') return { ok: draft.payload.projectId === projectId && draft.payload.baseRevision === baseRevision, alreadyConfirmed: true, draft };
  if (draft.status !== 'draft') return { ok: false, reason: 'not_open' };
  if (draft.payload.projectId !== projectId || draft.payload.baseRevision !== baseRevision) return { ok: false, reason: 'stale_draft' };
  if (hasActiveInvoice || !Number.isInteger(savedRevision) || savedRevision !== baseRevision + 1 || !Array.isArray(savedItems)) return { ok: false, reason: 'quote_not_saved' };
  draft.status = 'confirmed';
  draft.confirmedAt = confirmedAt;
  draft.confirmedRevision = savedRevision;
  draft.editDeltas = quoteEditDeltas(draft.payload.items, savedItems);
  return { ok: true, alreadyConfirmed: false, draft };
}

function discardAgentDraft(copilot, id, discardedAt = new Date().toISOString()) {
  const draft = getAgentDraft(copilot, id);
  if (!draft) return { ok: false, reason: 'not_found' };
  if (draft.status !== 'draft') return { ok: false, reason: 'not_open' };
  draft.status = 'discarded';
  draft.discardedAt = discardedAt;
  return { ok: true, draft };
}

module.exports = { DRAFT_KINDS, MAX_DRAFTS_PER_INSTALLER, confirmQuoteAgentDraft, createAgentDraft, discardAgentDraft, getAgentDraft, listAgentDrafts, quoteEditDeltas };
