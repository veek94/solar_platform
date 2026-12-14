'use strict';

const { createHash } = require('node:crypto');

const LEGACY_ENTITIES = new Set([
  'customer', 'project', 'catalog_item', 'quote', 'quote_version',
  'invoice', 'invoice_stage', 'payment', 'message', 'notice',
  'customer_link', 'design', 'journal_entry', 'project_photo'
]);
const LEGACY_ID_NAMESPACE = Buffer.from('2ed6657a3bb948caa2048b6bec2d9b82', 'hex');

function schemaName(value) {
  if (typeof value !== 'string' || !/^[A-Za-z_][A-Za-z0-9_]{0,62}$/.test(value)) {
    throw new Error('DATABASE_SCHEMA must be a valid PostgreSQL schema name.');
  }
  return `"${value}"`;
}

function derivedLegacyKey(kind, legacyId, ordinal) {
  if (typeof kind !== 'string' || !/^[a-z][a-z0-9_-]{0,30}$/.test(kind)
    || typeof legacyId !== 'string' || !legacyId.trim() || legacyId.length > 200
    || (ordinal !== undefined && (!Number.isInteger(ordinal) || ordinal < 1 || ordinal > 100000))) {
    throw new Error('A valid legacy child-key input is required.');
  }
  const digest = createHash('sha256').update(legacyId).digest('hex');
  return `${kind}:${digest}${ordinal === undefined ? '' : `:${ordinal}`}`;
}

function deterministicLegacyUuid(installerId, entity, legacyId) {
  if (typeof installerId !== 'string' || !/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(installerId)) {
    throw new Error('A valid installer UUID is required to resolve a legacy ID.');
  }
  if (!LEGACY_ENTITIES.has(entity)) throw new Error('Legacy entity type is unsupported.');
  if (typeof legacyId !== 'string' || !legacyId.trim() || legacyId.length > 200) throw new Error('Legacy ID must contain 1–200 characters.');
  const digest = createHash('sha1')
    .update(LEGACY_ID_NAMESPACE)
    .update(`${installerId.toLowerCase()}\0${entity}\0${legacyId}`)
    .digest();
  digest[6] = (digest[6] & 0x0f) | 0x50;
  digest[8] = (digest[8] & 0x3f) | 0x80;
  const hex = digest.subarray(0, 16).toString('hex');
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}

async function resolveLegacyEntityId(client, installerId, entity, legacyId, { schema = 'public' } = {}) {
  if (!client || typeof client.query !== 'function') throw new Error('A PostgreSQL transaction client is required.');
  if (typeof installerId !== 'string' || !/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(installerId)) {
    throw new Error('A valid installer UUID is required to resolve a legacy ID.');
  }
  if (!LEGACY_ENTITIES.has(entity)) throw new Error('Legacy entity type is unsupported.');
  if (typeof legacyId !== 'string' || !legacyId.trim() || legacyId.length > 200) throw new Error('Legacy ID must contain 1–200 characters.');

  const table = `${schemaName(schema)}."legacy_entity_ids"`;
  const canonicalId = deterministicLegacyUuid(installerId, entity, legacyId);
  const inserted = await client.query(
    `INSERT INTO ${table} (installer_id, entity, legacy_id, canonical_id)
     VALUES ($1, $2, $3, $4) ON CONFLICT (installer_id, entity, legacy_id) DO NOTHING RETURNING canonical_id`,
    [installerId, entity, legacyId, canonicalId]
  );
  if (inserted.rows[0]) return inserted.rows[0].canonical_id;

  const existing = await client.query(
    `SELECT canonical_id FROM ${table} WHERE installer_id = $1 AND entity = $2 AND legacy_id = $3`,
    [installerId, entity, legacyId]
  );
  if (!existing.rows[0]) throw new Error('Legacy ID mapping disappeared during resolution.');
  return existing.rows[0].canonical_id;
}

module.exports = { LEGACY_ENTITIES, derivedLegacyKey, deterministicLegacyUuid, resolveLegacyEntityId };
