'use strict';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

function quoteIdentifier(value) {
  if (typeof value !== 'string' || !/^[A-Za-z_][A-Za-z0-9_]{0,62}$/.test(value)) {
    throw new Error('DATABASE_SCHEMA must be a valid PostgreSQL schema name.');
  }
  return `"${value}"`;
}

function validTimestamp(value) {
  if (typeof value !== 'string' && !(value instanceof Date)) return false;
  return Number.isFinite(value instanceof Date ? value.getTime() : Date.parse(value));
}

function analyzeLegacyReferrals(store) {
  const blockers = [];
  const add = (row, code) => blockers.push({ entity: 'referral', row, code });
  const installers = store?.installers == null ? [] : store.installers;
  if (!Array.isArray(installers)) {
    return { readyForMapping: false, count: 0, blockers: [{ entity: 'referral', row: 0, code: 'invalid_installer_collection' }] };
  }
  const ids = new Set();
  installers.forEach((installer, index) => {
    const id = String(installer?.id || '').toLowerCase();
    if (!UUID.test(id)) add(index + 1, 'invalid_installer_id');
    else if (ids.has(id)) add(index + 1, 'duplicate_installer_id');
    else ids.add(id);
  });

  const referrals = store?.referrals == null ? [] : store.referrals;
  if (!Array.isArray(referrals)) {
    return { readyForMapping: false, count: 0, blockers: [{ entity: 'referral', row: 0, code: 'invalid_collection' }] };
  }
  const referralIds = new Set();
  const referredIds = new Set();
  referrals.forEach((referral, index) => {
    const row = index + 1;
    if (!referral || typeof referral !== 'object' || Array.isArray(referral)) { add(row, 'invalid_record'); return; }
    const id = String(referral.id || '').toLowerCase();
    const referrerId = String(referral.referrerId || '').toLowerCase();
    const referredId = String(referral.referredId || '').toLowerCase();
    if (!UUID.test(id)) add(row, 'invalid_id');
    else if (referralIds.has(id)) add(row, 'duplicate_id');
    else referralIds.add(id);
    if (!UUID.test(referrerId) || !ids.has(referrerId)) add(row, 'missing_referrer');
    if (!UUID.test(referredId) || !ids.has(referredId)) add(row, 'missing_referred_installer');
    if (UUID.test(referrerId) && referrerId === referredId) add(row, 'self_referral');
    if (UUID.test(referredId)) {
      if (referredIds.has(referredId)) add(row, 'duplicate_referred_installer');
      else referredIds.add(referredId);
    }
    if (!validTimestamp(referral.createdAt)) add(row, 'invalid_created_at');
    if (referral.creditedAt != null && !validTimestamp(referral.creditedAt)) add(row, 'invalid_credited_at');
  });
  return { readyForMapping: blockers.length === 0, count: referrals.length, blockers };
}

function buildLegacyReferralRows(store) {
  const analysis = analyzeLegacyReferrals(store);
  if (!analysis.readyForMapping) {
    const codes = [...new Set(analysis.blockers.map(item => item.code))].join(', ');
    throw new Error(`Legacy referral data is not safe to map (${codes}). Run referral preflight and reconcile the source.`);
  }
  return (store.referrals || []).map(referral => ({
    id: referral.id.toLowerCase(),
    referrer_id: referral.referrerId.toLowerCase(),
    referred_id: referral.referredId.toLowerCase(),
    created_at: new Date(referral.createdAt).toISOString(),
    credited_at: referral.creditedAt == null ? null : new Date(referral.creditedAt).toISOString()
  })).sort((a, b) => a.id.localeCompare(b.id));
}

function normalizedTimestamp(value) {
  if (value == null) return null;
  const time = value instanceof Date ? value.getTime() : Date.parse(value);
  return Number.isFinite(time) ? time : null;
}

function assertReferralRowsMatch(actualRows, expectedRows) {
  const actualById = new Map();
  for (const row of actualRows) {
    const id = String(row.id || '').toLowerCase();
    if (!id || actualById.has(id)) throw new Error('Relational referrals contain duplicate or invalid IDs; reconcile before cutover.');
    actualById.set(id, row);
  }
  if (actualById.size !== expectedRows.length) {
    throw new Error('Relational referral row count does not match the verified snapshot; reconcile before cutover.');
  }
  for (const expected of expectedRows) {
    const actual = actualById.get(expected.id);
    if (!actual
      || String(actual.referrer_id || '').toLowerCase() !== expected.referrer_id
      || String(actual.referred_id || '').toLowerCase() !== expected.referred_id
      || normalizedTimestamp(actual.created_at) !== normalizedTimestamp(expected.created_at)
      || normalizedTimestamp(actual.credited_at) !== normalizedTimestamp(expected.credited_at)) {
      throw new Error('Relational referral details differ from the verified snapshot; reconcile before cutover.');
    }
  }
}

async function verifyInstallerRows(client, schema, installerIds) {
  const result = await client.query(
    `SELECT id::text AS id FROM ${schema}."installers" WHERE id = ANY($1::uuid[])`,
    [installerIds]
  );
  const found = new Set(result.rows.map(row => String(row.id).toLowerCase()));
  if (found.size !== installerIds.length || installerIds.some(id => !found.has(id))) {
    throw new Error('Relational referral backfill requires every installer in the verified source snapshot.');
  }
}

async function readReferralRows(client, schema, { forUpdate = false } = {}) {
  const result = await client.query(
    `SELECT id::text AS id, referrer_id::text AS referrer_id, referred_id::text AS referred_id, created_at, credited_at
     FROM ${schema}."referrals"
     ORDER BY id${forUpdate ? ' FOR UPDATE' : ''}`,
    []
  );
  return result.rows;
}

async function reconcileLegacyReferrals({ pool, installers, referrals = [], schema = 'public', readOnly = false }) {
  if (!pool || typeof pool.connect !== 'function') throw new Error('A PostgreSQL pool is required.');
  const snapshot = { installers, referrals };
  const expected = buildLegacyReferralRows(snapshot);
  const installerIds = [...new Set(installers.map(installer => String(installer.id).toLowerCase()))].sort();
  const schemaIdentifier = quoteIdentifier(schema);
  const client = await pool.connect();
  try {
    await client.query(readOnly ? 'BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY' : 'BEGIN');
    if (!readOnly) {
      await client.query('SELECT pg_advisory_xact_lock(hashtext($1))', [`sunwise-legacy-referral-backfill:${schema}`]);
      await client.query(`LOCK TABLE ${schemaIdentifier}."referrals" IN SHARE ROW EXCLUSIVE MODE`);
    }
    await verifyInstallerRows(client, schemaIdentifier, installerIds);

    let actual = await readReferralRows(client, schemaIdentifier, { forUpdate: !readOnly });
    const byId = new Map(actual.map(row => [String(row.id).toLowerCase(), row]));
    for (const row of expected) {
      if (byId.has(row.id)) continue;
      if (readOnly) continue;
      await client.query(
        `INSERT INTO ${schemaIdentifier}."referrals" (id, referrer_id, referred_id, created_at, credited_at)
         VALUES ($1, $2, $3, $4, $5) ON CONFLICT (id) DO NOTHING`,
        [row.id, row.referrer_id, row.referred_id, row.created_at, row.credited_at]
      );
    }
    if (!readOnly) actual = await readReferralRows(client, schemaIdentifier, { forUpdate: true });
    assertReferralRowsMatch(actual, expected);
    await client.query('COMMIT');
    return { verified: true, referralCount: expected.length, readOnly };
  } catch (error) {
    try { await client.query('ROLLBACK'); } catch {}
    throw error;
  } finally {
    client.release();
  }
}

function backfillLegacyReferrals(options) {
  return reconcileLegacyReferrals({ ...options, readOnly: false });
}

function verifyLegacyReferrals(options) {
  return reconcileLegacyReferrals({ ...options, readOnly: true });
}

module.exports = {
  analyzeLegacyReferrals,
  assertReferralRowsMatch,
  backfillLegacyReferrals,
  buildLegacyReferralRows,
  verifyLegacyReferrals
};
