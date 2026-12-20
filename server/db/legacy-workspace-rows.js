'use strict';

const { derivedLegacyKey, deterministicLegacyUuid } = require('./legacy-ids');
const { encryptField } = require('../security');

function isRecord(value) { return !!value && typeof value === 'object' && !Array.isArray(value); }

function mappedLegacyId(installerId, entity, legacyId, idMap) {
  return idMap?.get(`${entity}\0${legacyId}`) || deterministicLegacyUuid(installerId, entity, legacyId);
}

function jsonCopy(value, label, maxBytes = 1_000_000) {
  let serialized;
  try { serialized = JSON.stringify(value); } catch { throw new Error(`Legacy ${label} cannot be represented as JSON.`); }
  if (serialized === undefined || Buffer.byteLength(serialized) > maxBytes) throw new Error(`Legacy ${label} exceeds the safe storage limit.`);
  return JSON.parse(serialized);
}

function timestamp(value, label, { allowEpoch = false, dateOnly = false } = {}) {
  if (value == null || value === '') return null;
  if (allowEpoch && (typeof value === 'number' || (typeof value === 'string' && /^\d{10,13}$/.test(value)))) {
    const numeric = Number(value);
    const millis = numeric < 100_000_000_000 ? numeric * 1000 : numeric;
    const date = new Date(millis);
    if (Number.isFinite(date.getTime())) return date.toISOString();
  }
  if (dateOnly && typeof value === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(value)) {
    const date = new Date(`${value}T00:00:00.000Z`);
    if (Number.isFinite(date.getTime()) && date.toISOString().slice(0, 10) === value) return date.toISOString();
  }
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,9})?(?:Z|[+-]\d{2}:\d{2})$/i.test(value)
    || !Number.isFinite(Date.parse(value))) throw new Error(`Legacy ${label} timestamp is invalid.`);
  return value;
}

function senderType(value) {
  const normalized = String(value || '').trim().toLowerCase();
  const senders = new Map([['installer', 'installer'], ['customer', 'customer'], ['agent', 'agent'], ['system', 'system']]);
  return senders.get(normalized) || null;
}

function noticeStatus(value) {
  const normalized = String(value || 'Needs installer verification').trim().toLowerCase();
  if (['needs installer verification', 'pending', 'awaiting review'].includes(normalized)) return 'pending';
  if (['verified and recorded', 'accepted', 'verified'].includes(normalized)) return 'accepted';
  if (['rejected', 'declined'].includes(normalized)) return 'rejected';
  return null;
}

function positiveKobo(value, label) {
  const amount = Number(value);
  if (!Number.isFinite(amount) || amount <= 0 || amount > Number.MAX_SAFE_INTEGER / 100) throw new Error(`Legacy ${label} amount is invalid.`);
  const result = Math.round(amount * 100);
  if (!Number.isSafeInteger(result) || result <= 0) throw new Error(`Legacy ${label} amount is invalid.`);
  return result;
}

function encryptLegacyText(value, field, rowId, fieldKeys, activeKid) {
  if (typeof value !== 'string') throw new Error(`Legacy ${field} text is invalid.`);
  if (!Number.isInteger(Number(activeKid)) || !fieldKeys?.[Number(activeKid)]) {
    throw new Error('FIELD_KEYS and FIELD_KEY_ACTIVE are required to migrate private workspace text.');
  }
  return encryptField(value, fieldKeys, activeKid, `${field}:${rowId}`);
}

function buildLegacyWorkspaceRows(installer, { idMap, catalogIds = new Map(), fieldKeys, activeKid } = {}) {
  if (!isRecord(installer) || !isRecord(installer.workspace)) throw new Error('Legacy installer workspace is invalid.');
  const { workspace } = installer;
  const projects = Array.isArray(workspace.projects) ? workspace.projects : [];
  const invoices = Array.isArray(workspace.invoices) ? workspace.invoices : [];
  const projectById = new Map(projects.map(project => [project.id, project]));
  const invoiceById = new Map(invoices.map(invoice => [invoice.id, invoice]));
  const messages = [], notices = [], customerLinks = [], journalEntries = [], photos = [];

  for (const project of projects) {
    if (!isRecord(project) || typeof project.id !== 'string') throw new Error('Legacy project workspace data is invalid.');
    const projectId = mappedLegacyId(installer.id, 'project', project.id, idMap);
    for (let index = 0; index < (project.customerMessages || []).length; index += 1) {
      const message = project.customerMessages[index];
      const sender = senderType(message?.from || message?.sender);
      const body = String(message?.message ?? message?.body ?? '');
      if (!isRecord(message) || !sender || !body.trim() || body.length > 4000) throw new Error('Legacy project message cannot be mapped.');
      let invoiceId = null;
      if (message.invoiceId) {
        const invoice = invoiceById.get(message.invoiceId);
        if (!invoice || invoice.projectId !== project.id) throw new Error('Legacy project message references a missing invoice.');
        invoiceId = mappedLegacyId(installer.id, 'invoice', invoice.id, idMap);
      }
      messages.push({
        id: mappedLegacyId(installer.id, 'message', derivedLegacyKey('customer-message', project.id, index + 1), idMap),
        project_id: projectId,
        sender,
        body,
        invoice_id: invoiceId,
        created_at: timestamp(message.createdAt, 'project message createdAt')
      });
    }

    const access = project.customerAccess;
    if (access != null) {
      if (!isRecord(access) || typeof access.tokenHash !== 'string' || !/^[a-f0-9]{64}$/i.test(access.tokenHash)) {
        throw new Error('Legacy customer-link token hash is invalid.');
      }
      const createdAt = timestamp(access.createdAt, 'customer link createdAt');
      const expiresAt = access.expiresAt == null
        ? (createdAt ? new Date(Date.parse(createdAt) + 30 * 24 * 60 * 60 * 1000).toISOString() : null)
        : timestamp(access.expiresAt, 'customer link expiresAt', { allowEpoch: true });
      if (!createdAt || !expiresAt) throw new Error('Legacy customer-link dates are missing.');
      customerLinks.push({
        id: mappedLegacyId(installer.id, 'customer_link', project.id, idMap),
        project_id: projectId,
        token_hash: Buffer.from(access.tokenHash, 'hex'),
        expires_at: expiresAt,
        revoked_at: timestamp(access.revokedAt, 'customer link revokedAt')
          || (access.revokedAt == null ? null : (() => { throw new Error('Legacy customer-link revocation date is invalid.'); })()),
        created_at: createdAt
      });
    }

    if (project.journal != null && !Array.isArray(project.journal)) throw new Error('Legacy project journal is invalid.');
    for (let entryIndex = 0; entryIndex < (project.journal || []).length; entryIndex += 1) {
      const entry = project.journal[entryIndex];
      const entryKey = typeof entry?.id === 'string' && entry.id.trim()
        ? entry.id
        : derivedLegacyKey('journal-entry', project.id, entryIndex + 1);
      if (!isRecord(entry) || typeof entry.stage !== 'string' || !entry.stage.trim() || entry.stage.length > 100
        || typeof entry.note !== 'string' || !entry.note.trim() || entry.note.length > 1200) {
        throw new Error('Legacy project journal entry is invalid.');
      }
      const entryId = mappedLegacyId(installer.id, 'journal_entry', entryKey, idMap);
      const createdAt = timestamp(entry.createdAt, 'journal entry createdAt');
      if (!createdAt) throw new Error('Legacy journal entry date is missing.');
      journalEntries.push({
        id: entryId,
        project_id: projectId,
        stage: entry.stage.trim(),
        note_enc: encryptLegacyText(entry.note, 'project_journal_entries.note_enc', entryId, fieldKeys, activeKid),
        include_in_portfolio: entry.includeInPortfolio === true,
        created_at: createdAt
      });
      if (entry.photos != null && !Array.isArray(entry.photos)) throw new Error('Legacy project journal photos are invalid.');
      for (let photoIndex = 0; photoIndex < (entry.photos || []).length; photoIndex += 1) {
        const photo = entry.photos[photoIndex];
        if (!isRecord(photo) || typeof photo.id !== 'string' || !photo.id.trim() || photo.id.length > 200) {
          throw new Error('Legacy project journal photo reference is invalid.');
        }
        const photoId = mappedLegacyId(installer.id, 'project_photo', photo.id, idMap);
        photos.push({
          id: photoId,
          project_id: projectId,
          object_key: photoId,
          public: photo.public === true,
          created_at: createdAt,
          journal_entry_id: entryId,
          name_enc: encryptLegacyText(String(photo.name || entry.stage).slice(0, 120), 'project_photos.name_enc', photoId, fieldKeys, activeKid),
          content_type: ['image/jpeg', 'image/png', 'image/webp'].includes(photo.contentType) ? photo.contentType : null,
          legacy_photo_id: photo.id,
          source_project_id: project.id,
          photo_index: photoIndex
        });
      }
    }
  }

  const invoiceChains = new Map();
  for (const invoice of invoices) {
    if (!invoice.replaces) invoiceChains.set(invoice.id, [invoice]);
  }
  for (const chain of invoiceChains.values()) {
    let current = chain[0];
    while (current.replacedBy) {
      current = invoiceById.get(current.replacedBy);
      if (!current) throw new Error('Legacy invoice notice revision chain is incomplete.');
      chain.push(current);
    }
    const leaf = chain.at(-1);
    for (let index = 0; index < (leaf.paymentNotices || []).length; index += 1) {
      const notice = leaf.paymentNotices[index];
      const status = noticeStatus(notice?.status);
      const reference = notice?.reference == null ? null : String(notice.reference).trim();
      if (!isRecord(notice) || !status || (reference && reference.length > 200)) throw new Error('Legacy payment notice cannot be mapped.');
      const stageId = mappedLegacyId(installer.id, 'invoice_stage', derivedLegacyKey('invoice-stage', leaf.id, 1), idMap);
      notices.push({
        id: mappedLegacyId(installer.id, 'notice', derivedLegacyKey('payment-notice', leaf.id, index + 1), idMap),
        project_id: mappedLegacyId(installer.id, 'project', leaf.projectId, idMap),
        stage_id: stageId,
        amount_kobo: notice.amount == null ? null : positiveKobo(notice.amount, 'payment notice'),
        reference,
        sender_name: notice.senderName == null ? null : String(notice.senderName).slice(0, 200),
        proof_file_key: null,
        status,
        payment_id: null,
        created_at: timestamp(notice.createdAt, 'payment notice createdAt'),
        resolved_at: timestamp(notice.resolvedAt, 'payment notice resolvedAt')
      });
    }
  }

  const customCategories = workspace.customCategories == null ? [] : workspace.customCategories;
  const quoteDefaults = workspace.quoteDefaults == null ? [] : workspace.quoteDefaults;
  if (!Array.isArray(customCategories) || !Array.isArray(quoteDefaults)) throw new Error('Legacy workspace preferences are invalid.');
  const preferences = {
    installer_id: installer.id,
    custom_categories: jsonCopy(customCategories, 'custom categories', 20_000),
    quote_defaults: jsonCopy(quoteDefaults.map(row => ({ ...row, catalogId: row?.catalogId ? (catalogIds.get(row.catalogId) || mappedLegacyId(installer.id, 'catalog_item', row.catalogId, idMap)) : null })), 'quote defaults', 100_000),
    sizing_params: workspace.sizingParams == null ? null : jsonCopy(workspace.sizingParams, 'sizing defaults', 20_000),
    sizing_params_version: workspace.sizingParamsVersion == null ? null : String(workspace.sizingParamsVersion).slice(0, 120)
  };

  let copilot = [];
  if (installer.copilot != null) {
    if (!isRecord(installer.copilot) || typeof installer.copilot.consentVersion !== 'string' || !installer.copilot.consentVersion.trim()
      || !Array.isArray(installer.copilot.messages) || installer.copilot.messages.length > 80) throw new Error('Legacy copilot data is invalid.');
    copilot = installer.copilot.messages.map(message => {
      if (!isRecord(message) || !['user', 'assistant'].includes(message.role) || typeof message.content !== 'string' || message.content.length > 4000) {
        throw new Error('Legacy copilot message is invalid.');
      }
      return { role: message.role, content: message.content, createdAt: timestamp(message.createdAt, 'copilot message createdAt') };
    });
  }
  const copilotState = installer.copilot ? {
    installer_id: installer.id,
    consent_version: installer.copilot.consentVersion,
    consented_at: timestamp(installer.copilot.consentAt, 'copilot consent date'),
    messages_enc: encryptLegacyText(JSON.stringify(copilot), 'copilot_state.messages_enc', installer.id, fieldKeys, activeKid)
  } : null;

  return { messages, notices, customerLinks, journalEntries, photos, preferences, copilotState };
}

module.exports = { buildLegacyWorkspaceRows, jsonCopy, timestamp, senderType, noticeStatus, encryptLegacyText };
