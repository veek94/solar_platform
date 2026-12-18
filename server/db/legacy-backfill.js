'use strict';

const { createHash } = require('node:crypto');
const { buildLegacyInstallerRow } = require('./legacy-installer-row');
const { buildLegacyInstallerState } = require('./legacy-installer-state');
const { buildLegacySessionRows } = require('./legacy-sessions');
const { buildLegacyCoreRows } = require('./legacy-core-rows');
const { buildLegacyFinancialRows, revisionChains } = require('./legacy-financial-rows');
const { buildLegacyWorkspaceRows } = require('./legacy-workspace-rows');
const { derivedLegacyKey, deterministicLegacyUuid, resolveLegacyEntityId } = require('./legacy-ids');
const { analyzeLegacyBackfill } = require('./legacy-backfill-preflight');
const { decryptField } = require('../security');
const { validatePhotoPayload } = require('./legacy-media');
const { decodeStore, loadEncryptionKey } = require('../../store-crypto');

function quoteIdentifier(value) {
  if (typeof value !== 'string' || !/^[A-Za-z_][A-Za-z0-9_]{0,62}$/.test(value)) throw new Error('DATABASE_SCHEMA must be a valid PostgreSQL schema name.');
  return `"${value}"`;
}

function stableJson(value) {
  if (Array.isArray(value)) return `[${value.map(stableJson).join(',')}]`;
  if (value && typeof value === 'object') {
    return `{${Object.keys(value).sort().map(key => `${JSON.stringify(key)}:${stableJson(value[key])}`).join(',')}}`;
  }
  return JSON.stringify(value);
}

function sourceHash(installer, mediaRecords = [], sessions = []) {
  const mediaDigests = [...mediaRecords].map(record => ({
    photoId: record.photoId,
    projectId: record.projectId,
    payloadSha256: createHash('sha256').update(record.payload).digest('hex')
  })).sort((a, b) => `${a.projectId}\0${a.photoId}`.localeCompare(`${b.projectId}\0${b.photoId}`));
  const sessionState = sessions.filter(session => String(session?.installerId || '').toLowerCase() === String(installer?.id || '').toLowerCase())
    .map(session => ({ hash: String(session.hash || '').toLowerCase(), expires: session.expires }))
    .sort((a, b) => a.hash.localeCompare(b.hash));
  return createHash('sha256').update(stableJson({ installer, mediaDigests, sessionState })).digest();
}

async function assertSourceMatchesCurrentSnapshot(client, schema, installer, sessions, dataEncryptionKey) {
  const key = loadEncryptionKey(dataEncryptionKey || '');
  if (!key) throw new Error('DATA_ENCRYPTION_KEY is required to compare the backfill source with the active workspace snapshot.');
  const current = await client.query(
    `SELECT payload FROM ${schema}."sunwise_workspace_state" WHERE id = 1 FOR SHARE`
  );
  if (!current.rows.length) {
    throw new Error('The active PostgreSQL workspace snapshot is missing; seed or restore the matching snapshot before relational backfill.');
  }

  let currentStore;
  try { currentStore = decodeStore(current.rows[0].payload, key, { requireEncryption: true }); }
  catch { throw new Error('The active PostgreSQL workspace snapshot could not be authenticated; stop and reconcile before relational backfill.'); }
  if (!Array.isArray(currentStore?.installers) || !Array.isArray(currentStore?.sessions)) {
    throw new Error('The active PostgreSQL workspace snapshot is invalid; stop and reconcile before relational backfill.');
  }

  const installerId = String(installer.id).toLowerCase();
  const matches = currentStore.installers.filter(entry => String(entry?.id || '').toLowerCase() === installerId);
  if (matches.length !== 1) {
    throw new Error('The source backup installer does not match the active PostgreSQL workspace snapshot; take a fresh consistent backup.');
  }
  const currentSessions = currentStore.sessions.filter(session => String(session?.installerId || '').toLowerCase() === installerId);
  const sourceSessions = sessions.filter(session => String(session?.installerId || '').toLowerCase() === installerId);
  if (!sourceHash(installer, [], sourceSessions).equals(sourceHash(matches[0], [], currentSessions))) {
    throw new Error('The source backup has changed since it was taken; take a fresh consistent backup and rerun preflight before relational backfill.');
  }
}

function uniqueMediaRecords(records = []) {
  const bySource = new Map();
  for (const record of records) {
    const key = `${record.projectId}\0${record.photoId}`;
    const previous = bySource.get(key);
    if (previous && previous.payload !== record.payload) throw new Error('Source media copies differ; reconcile them before relational backfill.');
    bySource.set(key, record);
  }
  return [...bySource.values()];
}

function comparableTimestamp(value) {
  if (value == null) return null;
  const time = value instanceof Date ? value.getTime() : Date.parse(value);
  return Number.isFinite(time) ? time : null;
}

function comparableDate(value) {
  if (value == null) return null;
  if (value instanceof Date) return Number.isFinite(value.getTime()) ? value.toISOString().slice(0, 10) : null;
  const text = String(value);
  return /^\d{4}-\d{2}-\d{2}$/.test(text) ? text : null;
}

function comparableJson(value) {
  try { return stableJson(typeof value === 'string' ? JSON.parse(value) : value); } catch { return null; }
}

function decrypted(value, keys, aad) {
  if (value == null) return null;
  return decryptField(Buffer.isBuffer(value) ? value : Buffer.from(value), keys, aad);
}

function assertInstallerMatches(existing, installer, expected, fieldKeys) {
  let phone, address;
  try {
    phone = decrypted(existing.business_phone_enc, fieldKeys, `installers.business_phone_enc:${installer.id}`);
    address = decrypted(existing.business_address_enc, fieldKeys, `installers.business_address_enc:${installer.id}`);
  } catch {
    throw new Error('Existing installer encryption cannot be verified with the configured FIELD_KEYS.');
  }
  const matches = existing.email === expected.email
    && existing.password_hash === expected.password_hash
    && existing.installer_name === expected.installer_name
    && existing.business_name === expected.business_name
    && phone === (String(installer.businessProfile?.phone || '').trim() || null)
    && address === (String(installer.businessProfile?.address || '').trim() || null)
    && existing.service_area === (String(installer.businessProfile?.serviceArea || '').trim() || null)
    && existing.plan === expected.plan
    && comparableTimestamp(existing.plan_started_at) === comparableTimestamp(expected.plan_started_at)
    && comparableDate(existing.paid_through) === expected.paid_through
    && String(existing.founding_price_kobo ?? '') === String(expected.founding_price_kobo ?? '')
    && comparableDate(existing.founding_price_until) === expected.founding_price_until
    && existing.registration_number === expected.registration_number
    && existing.city === expected.city
    && existing.state_code === expected.state_code
    && existing.referral_code === expected.referral_code
    && existing.slug === expected.slug
    && existing.show_public_profile === expected.show_public_profile
    && comparableJson(existing.rates ?? {}) === comparableJson(expected.rates ?? '{}')
    && Number(existing.margin_floor ?? 0) === Number(expected.margin_floor ?? 0)
    && comparableTimestamp(existing.email_verified_at) === comparableTimestamp(expected.email_verified_at)
    && comparableTimestamp(existing.phone_verified_at) === comparableTimestamp(expected.phone_verified_at)
    && comparableTimestamp(existing.verified_at) === comparableTimestamp(expected.verified_at)
    && existing.data_use_consent === expected.data_use_consent
    && comparableTimestamp(existing.data_use_consent_at) === comparableTimestamp(expected.data_use_consent_at)
    && existing.whatsapp_e164 === expected.whatsapp_e164
    && Number(existing.version) === Number(expected.version)
    && comparableTimestamp(existing.created_at) === comparableTimestamp(expected.created_at)
    && comparableTimestamp(existing.first_quote_reached_customer_at) === comparableTimestamp(expected.first_quote_reached_customer_at);
  if (!matches) throw new Error('Existing normalized installer details differ from the legacy snapshot; reconcile them before backfill.');
}

async function insertRows(client, table, rows) {
  for (const row of rows) {
    const entries = Object.entries(row).filter(([, value]) => value !== undefined);
    if (!entries.length) continue;
    const columns = entries.map(([column]) => {
      if (!/^[a-z_]+$/.test(column)) throw new Error('Legacy row contains an unsupported database column.');
      return `"${column}"`;
    });
    const values = entries.map(([, value]) => value);
    const placeholders = values.map((_, index) => `$${index + 1}`);
    const conflictTarget = row.id ? '(id)' : row.installer_id ? '(installer_id)' : row.quote_version_id ? '(quote_version_id, position)' : '(project_id, position)';
    const result = await client.query(
      `INSERT INTO ${table} (${columns.join(', ')}) VALUES (${placeholders.join(', ')}) ON CONFLICT ${conflictTarget} DO NOTHING RETURNING 1`,
      values
    );
    if (result.rowCount === 0) {
      throw new Error(`Legacy backfill found a pre-existing ${table} row without a matching completion receipt; reconcile before retrying.`);
    }
  }
}

async function insertPriceHistoryRows(client, schema, rows) {
  for (const row of rows) {
    const result = await client.query(
      `INSERT INTO ${schema}."price_history"
        (installer_id, catalog_item_id, product_key, region, cost_kobo, price_kobo, source, valid_from, recorded_at)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9) RETURNING id`,
      [row.installer_id, row.catalog_item_id, row.product_key, row.region, row.cost_kobo, row.price_kobo, row.source, row.valid_from, row.recorded_at]
    );
    if (result.rowCount !== 1) throw new Error('Legacy price history could not be inserted; reconcile before retrying.');
  }
}

async function rowExistsForInstaller(client, schema, table, installerId) {
  const result = await client.query(
    `SELECT EXISTS (SELECT 1 FROM ${schema}."${table}" WHERE installer_id = $1) AS present`,
    [installerId]
  );
  return result.rows[0]?.present === true;
}

async function ensureEmptyInstallerDataset(client, schema, installerId) {
  for (const table of ['sessions', 'customers', 'catalog_items', 'projects', 'quotes', 'invoices', 'installer_account_state', 'installer_identity_submissions']) {
    if (await rowExistsForInstaller(client, schema, table, installerId)) {
      throw new Error(`Normalized ${table} already exist for this installer without a backfill receipt; reconcile before running backfill.`);
    }
  }
  const priceHistory = await client.query(`SELECT EXISTS (SELECT 1 FROM ${schema}."price_history" WHERE installer_id = $1) AS present`, [installerId]);
  if (priceHistory.rows[0]?.present === true) throw new Error('Normalized price history already exists for this installer without a backfill receipt; reconcile before running backfill.');
}

function reconciliationQuery(schema) {
  const counts = {
    installers: `SELECT COUNT(*)::int FROM ${schema}."installers" WHERE id = $1`,
    customers: `SELECT COUNT(*)::int FROM ${schema}."customers" WHERE installer_id = $1`,
    catalog_items: `SELECT COUNT(*)::int FROM ${schema}."catalog_items" WHERE installer_id = $1`,
    price_history: `SELECT COUNT(*)::int FROM ${schema}."price_history" WHERE installer_id = $1`,
    projects: `SELECT COUNT(*)::int FROM ${schema}."projects" WHERE installer_id = $1`,
    project_appliances: `SELECT COUNT(*)::int FROM ${schema}."project_appliances" a JOIN ${schema}."projects" p ON p.id = a.project_id WHERE p.installer_id = $1`,
    designs: `SELECT COUNT(*)::int FROM ${schema}."designs" d JOIN ${schema}."projects" p ON p.id = d.project_id WHERE p.installer_id = $1`,
    quotes: `SELECT COUNT(*)::int FROM ${schema}."quotes" WHERE installer_id = $1`,
    quote_versions: `SELECT COUNT(*)::int FROM ${schema}."quote_versions" v JOIN ${schema}."quotes" q ON q.id = v.quote_id WHERE q.installer_id = $1`,
    quote_lines: `SELECT COUNT(*)::int FROM ${schema}."quote_lines" l JOIN ${schema}."quote_versions" v ON v.id = l.quote_version_id JOIN ${schema}."quotes" q ON q.id = v.quote_id WHERE q.installer_id = $1`,
    invoices: `SELECT COUNT(*)::int FROM ${schema}."invoices" WHERE installer_id = $1`,
    invoice_stages: `SELECT COUNT(*)::int FROM ${schema}."invoice_stages" s JOIN ${schema}."invoices" i ON i.id = s.invoice_id WHERE i.installer_id = $1`,
    payments: `SELECT COUNT(*)::int FROM ${schema}."payments" pay JOIN ${schema}."invoice_stages" s ON s.id = pay.stage_id JOIN ${schema}."invoices" i ON i.id = s.invoice_id WHERE i.installer_id = $1`,
    customer_links: `SELECT COUNT(*)::int FROM ${schema}."customer_links" cl JOIN ${schema}."projects" p ON p.id = cl.project_id WHERE p.installer_id = $1`,
    messages: `SELECT COUNT(*)::int FROM ${schema}."messages" m JOIN ${schema}."projects" p ON p.id = m.project_id WHERE p.installer_id = $1`,
    notices: `SELECT COUNT(*)::int FROM ${schema}."notices" n JOIN ${schema}."projects" p ON p.id = n.project_id WHERE p.installer_id = $1`,
    project_journal_entries: `SELECT COUNT(*)::int FROM ${schema}."project_journal_entries" j JOIN ${schema}."projects" p ON p.id = j.project_id WHERE p.installer_id = $1`,
    project_photos: `SELECT COUNT(*)::int FROM ${schema}."project_photos" ph JOIN ${schema}."projects" p ON p.id = ph.project_id WHERE p.installer_id = $1`,
    sunwise_project_media: `SELECT COUNT(*)::int FROM ${schema}."sunwise_project_media" WHERE installer_id = $1`,
    installer_preferences: `SELECT COUNT(*)::int FROM ${schema}."installer_preferences" WHERE installer_id = $1`,
    copilot_state: `SELECT COUNT(*)::int FROM ${schema}."copilot_state" WHERE installer_id = $1`,
    installer_account_state: `SELECT COUNT(*)::int FROM ${schema}."installer_account_state" WHERE installer_id = $1`,
    installer_identity_submissions: `SELECT COUNT(*)::int FROM ${schema}."installer_identity_submissions" WHERE installer_id = $1`,
    sessions: `SELECT COUNT(*)::int FROM ${schema}."sessions" WHERE installer_id = $1`,
    legacy_entity_ids: `SELECT COUNT(*)::int FROM ${schema}."legacy_entity_ids" WHERE installer_id = $1`
  };
  return `SELECT ${Object.entries(counts).map(([name, sql]) => `(${sql}) AS "${name}"`).join(',\n')}`;
}

async function verifyBackfillCounts(client, schema, installerId, expected) {
  const result = await client.query(reconciliationQuery(schema), [installerId]);
  const actual = result.rows[0] || {};
  const mismatches = Object.entries(expected)
    .filter(([table, count]) => Number(actual[table]) !== count)
    .map(([table]) => table);
  if (mismatches.length) {
    throw new Error(`Relational backfill row-count reconciliation failed for: ${mismatches.join(', ')}.`);
  }
}

async function verifyBackfillFinancialInvariants(client, schema, installerId) {
  const invariants = [
    {
      name: 'quote-version-totals',
      sql: `/* quote-version-totals */ SELECT v.id FROM ${schema}."quote_versions" v
        JOIN ${schema}."quotes" q ON q.id = v.quote_id
        LEFT JOIN ${schema}."quote_lines" l ON l.quote_version_id = v.id
        WHERE q.installer_id = $1
        GROUP BY v.id, v.subtotal_kobo, v.total_kobo, v.cost_total_kobo
        HAVING v.subtotal_kobo <> COALESCE(SUM(l.line_total_kobo), 0)
          OR v.total_kobo <> COALESCE(SUM(l.line_total_kobo), 0)
          OR v.cost_total_kobo <> COALESCE(SUM(ROUND(l.qty * l.unit_cost_kobo)::bigint), 0)`
    },
    {
      name: 'invoice-stage-totals',
      sql: `/* invoice-stage-totals */ SELECT i.id FROM ${schema}."invoices" i
        LEFT JOIN ${schema}."invoice_stages" s ON s.invoice_id = i.id
        WHERE i.installer_id = $1
        GROUP BY i.id, i.total_kobo
        HAVING i.total_kobo <> COALESCE(SUM(s.amount_kobo), 0)`
    },
    {
      name: 'paid-invoice-balances',
      sql: `/* paid-invoice-balances */ SELECT i.id FROM ${schema}."invoices" i
        JOIN ${schema}."invoice_stages" s ON s.invoice_id = i.id
        LEFT JOIN ${schema}."payments" p ON p.stage_id = s.id
        WHERE i.installer_id = $1 AND i.status IN ('paid', 'partial')
        GROUP BY i.id, i.status, i.total_kobo
        HAVING (i.status = 'paid' AND COALESCE(SUM(CASE p.kind WHEN 'receipt' THEN p.amount_kobo WHEN 'reversal' THEN -p.amount_kobo ELSE 0 END), 0) <> i.total_kobo)
          OR (i.status = 'partial' AND COALESCE(SUM(CASE p.kind WHEN 'receipt' THEN p.amount_kobo WHEN 'reversal' THEN -p.amount_kobo ELSE 0 END), 0) NOT BETWEEN 1 AND i.total_kobo - 1)`
    }
  ];
  for (const invariant of invariants) {
    const result = await client.query(invariant.sql, [installerId]);
    if (result.rows.length) throw new Error(`Relational backfill failed financial invariant: ${invariant.name}.`);
  }
}

function legacyIdEntries(installer, workspace) {
  const entries = new Map();
  const add = (entity, legacyId) => {
    const key = `${entity}\0${legacyId}`;
    if (!entries.has(key)) entries.set(key, { entity, legacyId });
  };
  for (const item of workspace.catalog) add('catalog_item', item.id);
  for (const project of workspace.projects) {
    add('customer', String(project.customerId || '').trim() || project.id);
    add('project', project.id);
    add('quote', derivedLegacyKey('project-quote', project.id));
    const quoteVersionCount = Array.isArray(project.revisions) ? project.revisions.length + 1 : 1;
    for (let revision = 1; revision <= quoteVersionCount; revision += 1) add('quote_version', derivedLegacyKey('project-quote-version', project.id, revision));
    if (project.design && typeof project.design === 'object') add('design', project.id);
    if (project.customerAccess) add('customer_link', project.id);
    for (let index = 0; index < (project.customerMessages || []).length; index += 1) {
      add('message', derivedLegacyKey('customer-message', project.id, index + 1));
    }
    for (let index = 0; index < (project.journal || []).length; index += 1) {
      const entry = project.journal[index];
      const entryKey = typeof entry?.id === 'string' && entry.id.trim() ? entry.id : derivedLegacyKey('journal-entry', project.id, index + 1);
      add('journal_entry', entryKey);
      for (const photo of entry?.photos || []) add('project_photo', String(photo?.id || ''));
    }
  }
  for (const chain of revisionChains(workspace.invoices)) {
    add('quote', derivedLegacyKey('invoice-quote', chain[0].id));
    for (const invoice of chain) {
      add('quote_version', derivedLegacyKey('invoice-quote-version', invoice.id));
      add('invoice', invoice.id);
      add('invoice_stage', derivedLegacyKey('invoice-stage', invoice.id, 1));
    }
    const leaf = chain.at(-1);
    for (let index = 0; index < (leaf.payments || []).length; index += 1) {
      add('payment', derivedLegacyKey('payment', leaf.id, index + 1));
    }
    for (let index = 0; index < (leaf.paymentNotices || []).length; index += 1) {
      add('notice', derivedLegacyKey('payment-notice', leaf.id, index + 1));
    }
  }
  if (installer.copilot) {
    // Copilot state is keyed by installer_id; no additional legacy entity ID is needed.
  }
  return [...entries.values()];
}

async function mapLegacyIds(client, installer, workspace, schema) {
  const map = new Map();
  for (const { entity, legacyId } of legacyIdEntries(installer, workspace)) {
    map.set(`${entity}\0${legacyId}`, await resolveLegacyEntityId(client, installer.id, entity, legacyId, { schema }));
  }
  return map;
}

function expectedBackfillCounts({ installer, sessions = [], fieldKeys, activeKid, dataEncryptionKey = '', mediaRecords = [], storedMediaCount = 0, now = Date.now() }) {
  const workspace = installer.workspace;
  const idEntries = legacyIdEntries(installer, workspace);
  const idMap = new Map(idEntries.map(({ entity, legacyId }) => [
    `${entity}\0${legacyId}`,
    deterministicLegacyUuid(installer.id, entity, legacyId)
  ]));
  const installerState = buildLegacyInstallerState(installer, { fieldKeys, activeKid, dataEncryptionKey });
  const sessionRows = buildLegacySessionRows(installer.id, sessions, { now });
  const core = buildLegacyCoreRows(installer, { fieldKeys, activeKid, idMap });
  const catalogIds = new Map(workspace.catalog.map((item, index) => [item.id, core.catalogItems[index].id]));
  const financial = buildLegacyFinancialRows(installer.id, workspace, { catalogIds, idMap });
  const workspaceRows = buildLegacyWorkspaceRows(installer, { catalogIds, idMap, fieldKeys, activeKid });
  const photoKeys = new Set(mediaRecords.map(record => `${record.projectId}\0${record.photoId}`));
  const photos = workspaceRows.photos.map(photo => `${photo.source_project_id}\0${photo.legacy_photo_id}`);
  if (photos.some(key => !photoKeys.has(key))) throw new Error('A project journal photo is missing from the source media store.');
  return {
    installers: 1,
    sessions: sessionRows.length,
    customers: core.customers.length,
    catalog_items: core.catalogItems.length,
    price_history: core.priceHistory.length,
    projects: core.projects.length,
    project_appliances: core.appliances.length,
    designs: core.designs.length,
    quotes: financial.quotes.length,
    quote_versions: financial.quoteVersions.length,
    quote_lines: financial.quoteLines.length,
    invoices: financial.invoices.length,
    invoice_stages: financial.invoiceStages.length,
    payments: financial.payments.length,
    customer_links: workspaceRows.customerLinks.length,
    messages: workspaceRows.messages.length,
    notices: workspaceRows.notices.length,
    project_journal_entries: workspaceRows.journalEntries.length,
    project_photos: workspaceRows.photos.length,
    sunwise_project_media: workspaceRows.photos.length + storedMediaCount,
    installer_preferences: 1,
    copilot_state: workspaceRows.copilotState ? 1 : 0,
    installer_account_state: 1,
    installer_identity_submissions: installerState.identitySubmission ? 1 : 0,
    legacy_entity_ids: idEntries.length
  };
}

async function verifyLegacyBackfill({ pool, installer, sessions = [], fieldKeys, activeKid, schema = 'public', mediaRecords = [], dataEncryptionKey = '', requireSourceMediaCopies = false, now = Date.now() }) {
  if (!pool || typeof pool.connect !== 'function') throw new Error('A PostgreSQL pool is required.');
  const schemaIdentifier = quoteIdentifier(schema);
  const installerSessions = sessions.filter(session => String(session?.installerId || '').toLowerCase() === installer.id.toLowerCase());
  mediaRecords = uniqueMediaRecords(mediaRecords);
  const mediaIds = new Set(mediaRecords.map(record => record.photoId));
  const preflight = analyzeLegacyBackfill({ installers: [installer], sessions: installerSessions }, {
    availableMediaIds: mediaIds, dataEncryptionKey, now
  });
  if (!preflight.readyForMapping) {
    const codes = [...new Set(preflight.blockers.map(item => item.code))].join(', ');
    throw new Error(`Legacy installer data is not safe to verify (${codes}). Run the read-only preflight for row details.`);
  }
  const mediaKey = loadEncryptionKey(dataEncryptionKey);
  const photoReferences = installer.workspace.projects.flatMap(project =>
    (project.journal || []).flatMap(entry => (entry.photos || []).map(photo => ({ projectId: project.id, photoId: photo.id })))
  );
  const mediaBySource = new Map(mediaRecords.map(record => [`${record.projectId}\0${record.photoId}`, record]));
  for (const reference of photoReferences) {
    const media = mediaBySource.get(`${reference.projectId}\0${reference.photoId}`);
    if (!media) throw new Error('A project journal photo is missing from the source media store.');
    validatePhotoPayload(media.payload, mediaKey);
  }
  const digest = sourceHash(installer, mediaRecords, installerSessions);
  const expected = expectedBackfillCounts({ installer, sessions: installerSessions, fieldKeys, activeKid, dataEncryptionKey, mediaRecords, now });
  const client = await pool.connect();
  try {
    await client.query('BEGIN READ ONLY');
    const receipt = await client.query(
      `SELECT source_sha256 FROM ${schemaIdentifier}."legacy_backfills" WHERE installer_id = $1`,
      [installer.id]
    );
    if (!receipt.rows[0]) throw new Error('No relational backfill receipt exists for this installer.');
    if (!Buffer.from(receipt.rows[0].source_sha256).equals(digest)) {
      throw new Error('The relational backfill receipt does not match this source snapshot. Reconcile before cutover.');
    }
    const photoIds = [...new Set(mediaRecords.map(record => record.photoId))];
    const sourceRows = photoIds.length ? await client.query(
      `SELECT id::text AS "photoId", project_id AS "projectId", payload
       FROM ${schemaIdentifier}."sunwise_project_media" WHERE installer_id = $1 AND id = ANY($2::uuid[])`,
      [installer.id, photoIds]
    ) : { rows: [] };
    const sourceByKey = new Map(mediaRecords.map(record => [`${record.projectId}\0${record.photoId}`, record]));
    for (const row of sourceRows.rows) {
      const source = sourceByKey.get(`${row.projectId}\0${row.photoId}`);
      if (!source || source.payload !== row.payload) throw new Error('Stored source media does not match the verified backup. Reconcile before cutover.');
    }
    if (requireSourceMediaCopies && sourceRows.rows.length !== mediaRecords.length) {
      throw new Error('Legacy media copies are missing while the snapshot-backed application still depends on them. Reconcile before cutover.');
    }
    expected.sunwise_project_media += sourceRows.rows.length;
    await verifyBackfillCounts(client, schemaIdentifier, installer.id, expected);
    await verifyBackfillFinancialInvariants(client, schemaIdentifier, installer.id);
    await client.query('COMMIT');
    return { installerId: installer.id, verified: true, sourceSha256: digest.toString('hex'), entityCounts: expected };
  } catch (error) {
    try { await client.query('ROLLBACK'); } catch {}
    throw error;
  } finally {
    client.release();
  }
}

async function insertInstaller(client, schema, installer, row, fieldKeys) {
  const existing = await client.query(`SELECT * FROM ${schema}."installers" WHERE id = $1 FOR UPDATE`, [installer.id]);
  if (existing.rows[0]) {
    assertInstallerMatches(existing.rows[0], installer, row, fieldKeys);
    return;
  }
  const entries = Object.entries(row).filter(([, value]) => value !== undefined);
  const columns = entries.map(([column]) => `"${column}"`);
  const values = entries.map(([, value]) => value);
  const placeholders = values.map((_, index) => `$${index + 1}`);
  await client.query(
    `INSERT INTO ${schema}."installers" (${columns.join(', ')}) VALUES (${placeholders.join(', ')})`,
    values
  );
}

async function insertSessionRows(client, schema, rows) {
  for (const row of rows) {
    const inserted = await client.query(
      `INSERT INTO ${schema}."sessions" (id_hash, installer_id, expires_at) VALUES ($1, $2, $3)
       ON CONFLICT (id_hash) DO NOTHING RETURNING 1`,
      [row.id_hash, row.installer_id, row.expires_at]
    );
    if (inserted.rowCount !== 1) throw new Error('Legacy session hash already exists in PostgreSQL; reconcile before retrying.');
  }
}

async function persistMediaRows(client, schema, installerId, sourceMedia, photoRows) {
  const photoBySource = new Map(photoRows.map(row => [`${row.source_project_id}\0${row.legacy_photo_id}`, row]));
  const mediaRows = [];
  for (const record of sourceMedia) {
    const key = `${record.projectId}\0${record.photoId}`;
    const photo = photoBySource.get(key);
    if (!photo || typeof record.payload !== 'string' || !record.payload) throw new Error('Legacy journal media payload cannot be mapped.');
    mediaRows.push({ id: photo.id, installer_id: installerId, project_id: photo.project_id, payload: record.payload });
  }
  await insertRows(client, `${schema}."sunwise_project_media"`, mediaRows);
  return mediaRows.length;
}

async function backfillLegacyInstaller({ pool, installer, sessions = [], fieldKeys, activeKid, schema = 'public', mediaRecords = [], mediaInPostgres = false, dataEncryptionKey = '' }) {
  if (!pool || typeof pool.connect !== 'function') throw new Error('A PostgreSQL pool is required.');
  const schemaIdentifier = quoteIdentifier(schema);
  const backfillNow = Date.now();
  const photoIds = new Set(mediaRecords.map(record => record.photoId));
  const installerSessions = sessions.filter(session => String(session?.installerId || '').toLowerCase() === installer.id.toLowerCase());
  const report = analyzeLegacyBackfill({ installers: [installer], sessions: installerSessions }, {
    ...(mediaInPostgres
      ? { mediaInPostgres: true, trustMediaInPostgres: true }
      : { availableMediaIds: photoIds }),
    dataEncryptionKey,
    now: backfillNow
  });
  if (!report.readyForMapping) {
    const codes = [...new Set(report.blockers.map(item => item.code))].join(', ');
    throw new Error(`Legacy installer data is not safe to map (${codes}). Run the read-only preflight for row details.`);
  }
  const installerRow = buildLegacyInstallerRow(installer, { fieldKeys, activeKid });
  const installerState = buildLegacyInstallerState(installer, { fieldKeys, activeKid, dataEncryptionKey });
  const sessionRows = buildLegacySessionRows(installer.id, installerSessions, { now: backfillNow });

  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    await client.query('SELECT pg_advisory_xact_lock(hashtext($1))', [`sunwise-legacy-backfill:${schema}:${installer.id}`]);
    await assertSourceMatchesCurrentSnapshot(client, schemaIdentifier, installer, installerSessions, dataEncryptionKey);
    await client.query(`LOCK TABLE ${schemaIdentifier}."sunwise_project_media" IN SHARE MODE`);
    const photoReferences = installer.workspace.projects.flatMap(project => (project.journal || []).flatMap(entry => (entry.photos || []).map(photo => ({ projectId: project.id, photoId: photo.id }))));
    let storedMedia = [];
    {
      const result = await client.query(
        `SELECT id::text AS "photoId", project_id AS "projectId", payload
         FROM ${schemaIdentifier}."sunwise_project_media" WHERE installer_id = $1 FOR UPDATE`,
        [installer.id]
      );
      storedMedia = result.rows;
      const referenceKeys = new Set(photoReferences.map(photo => `${photo.projectId}\0${photo.photoId}`));
      if (storedMedia.some(record => !referenceKeys.has(`${record.projectId}\0${record.photoId}`))) {
        throw new Error('PostgreSQL contains unreferenced project media; reconcile it before relational backfill.');
      }
    }
    const mediaBySource = new Map();
    for (const record of [...storedMedia, ...mediaRecords]) {
      const key = `${record.projectId}\0${record.photoId}`;
      const previous = mediaBySource.get(key);
      if (previous && previous.payload !== record.payload) throw new Error('Source media copies differ; reconcile them before relational backfill.');
      mediaBySource.set(key, record);
    }
    const sourceMedia = [...mediaBySource.values()];
    if (photoReferences.length) {
      const mediaKey = loadEncryptionKey(dataEncryptionKey);
      for (const media of sourceMedia) validatePhotoPayload(media.payload, mediaKey);
    }
    const sourceMediaKeys = new Set(sourceMedia.map(record => `${record.projectId}\0${record.photoId}`));
    for (const reference of photoReferences) {
      if (!sourceMediaKeys.has(`${reference.projectId}\0${reference.photoId}`)) throw new Error('A project journal photo is missing from the source media store; no relational data was committed.');
    }
    const digest = sourceHash(installer, sourceMedia, installerSessions);
    const prior = await client.query(
      `SELECT source_sha256 FROM ${schemaIdentifier}."legacy_backfills" WHERE installer_id = $1 FOR UPDATE`,
      [installer.id]
    );
    if (prior.rows[0]) {
      if (!Buffer.from(prior.rows[0].source_sha256).equals(digest)) {
        throw new Error('A different snapshot was already backfilled for this installer; reconciliation is required.');
      }
      await client.query('COMMIT');
      return { installerId: installer.id, entityCounts: report.counts, alreadyBackfilled: true };
    }

    await ensureEmptyInstallerDataset(client, schemaIdentifier, installer.id);
    await insertInstaller(client, schemaIdentifier, installer, installerRow, fieldKeys);
    await insertSessionRows(client, schemaIdentifier, sessionRows);
    await insertRows(client, `${schemaIdentifier}."installer_account_state"`, [installerState.accountState]);
    await insertRows(client, `${schemaIdentifier}."installer_identity_submissions"`, installerState.identitySubmission ? [installerState.identitySubmission] : []);
    const idMap = await mapLegacyIds(client, installer, installer.workspace, schema);
    const core = buildLegacyCoreRows(installer, { fieldKeys, activeKid, idMap });
    const catalogIds = new Map(installer.workspace.catalog.map((item, index) => [item.id, core.catalogItems[index].id]));
    const financial = buildLegacyFinancialRows(installer.id, installer.workspace, { catalogIds, idMap });
    const workspaceRows = buildLegacyWorkspaceRows(installer, { catalogIds, idMap, fieldKeys, activeKid });

    await insertRows(client, `${schemaIdentifier}."customers"`, core.customers);
    await insertRows(client, `${schemaIdentifier}."catalog_items"`, core.catalogItems);
    await insertPriceHistoryRows(client, schemaIdentifier, core.priceHistory);
    await insertRows(client, `${schemaIdentifier}."projects"`, core.projects);
    await insertRows(client, `${schemaIdentifier}."project_appliances"`, core.appliances);
    await insertRows(client, `${schemaIdentifier}."designs"`, core.designs);
    await insertRows(client, `${schemaIdentifier}."quotes"`, financial.quotes);
    await insertRows(client, `${schemaIdentifier}."quote_versions"`, financial.quoteVersions);
    await insertRows(client, `${schemaIdentifier}."quote_lines"`, financial.quoteLines);
    await insertRows(client, `${schemaIdentifier}."invoices"`, financial.invoices);
    await insertRows(client, `${schemaIdentifier}."invoice_stages"`, financial.invoiceStages);
    await insertRows(client, `${schemaIdentifier}."payments"`, financial.payments);
    await insertRows(client, `${schemaIdentifier}."customer_links"`, workspaceRows.customerLinks);
    await insertRows(client, `${schemaIdentifier}."messages"`, workspaceRows.messages);
    await insertRows(client, `${schemaIdentifier}."notices"`, workspaceRows.notices);
    await insertRows(client, `${schemaIdentifier}."project_journal_entries"`, workspaceRows.journalEntries);
    await insertRows(client, `${schemaIdentifier}."project_photos"`, workspaceRows.photos.map(({ legacy_photo_id, source_project_id, photo_index, ...row }) => row));
    const mediaRowCount = await persistMediaRows(client, schemaIdentifier, installer.id, sourceMedia, workspaceRows.photos);
    await insertRows(client, `${schemaIdentifier}."installer_preferences"`, [workspaceRows.preferences]);
    await insertRows(client, `${schemaIdentifier}."copilot_state"`, workspaceRows.copilotState ? [workspaceRows.copilotState] : []);

    await verifyBackfillCounts(client, schemaIdentifier, installer.id, {
      installers: 1,
      sessions: sessionRows.length,
      customers: core.customers.length,
      catalog_items: core.catalogItems.length,
      price_history: core.priceHistory.length,
      projects: core.projects.length,
      project_appliances: core.appliances.length,
      designs: core.designs.length,
      quotes: financial.quotes.length,
      quote_versions: financial.quoteVersions.length,
      quote_lines: financial.quoteLines.length,
      invoices: financial.invoices.length,
      invoice_stages: financial.invoiceStages.length,
      payments: financial.payments.length,
      customer_links: workspaceRows.customerLinks.length,
      messages: workspaceRows.messages.length,
      notices: workspaceRows.notices.length,
      project_journal_entries: workspaceRows.journalEntries.length,
      project_photos: workspaceRows.photos.length,
      sunwise_project_media: storedMedia.length + mediaRowCount,
      installer_preferences: 1,
      copilot_state: workspaceRows.copilotState ? 1 : 0,
      installer_account_state: 1,
      installer_identity_submissions: installerState.identitySubmission ? 1 : 0,
      legacy_entity_ids: idMap.size
    });
    await verifyBackfillFinancialInvariants(client, schemaIdentifier, installer.id);

    await client.query(
      `INSERT INTO ${schemaIdentifier}."legacy_backfills" (installer_id, source_sha256, entity_counts) VALUES ($1, $2, $3)`,
      [installer.id, digest, report.counts]
    );
    await client.query('COMMIT');
    return { installerId: installer.id, entityCounts: report.counts, alreadyBackfilled: false };
  } catch (error) {
    try { await client.query('ROLLBACK'); } catch {}
    throw error;
  } finally {
    client.release();
  }
}

module.exports = {
  backfillLegacyInstaller, verifyLegacyBackfill, expectedBackfillCounts, sourceHash, stableJson, uniqueMediaRecords,
  insertRows, insertPriceHistoryRows, ensureEmptyInstallerDataset, persistMediaRows
};
