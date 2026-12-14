const { randomBytes, randomUUID } = require('node:crypto');
const { snapshotCommandResponse } = require('./response-snapshot');

function database(schema) {
  if (typeof schema !== 'string' || !/^[A-Za-z_][A-Za-z0-9_]{0,62}$/.test(schema)) throw new Error('DATABASE_SCHEMA must be a valid PostgreSQL schema name.');
  return `"${schema}"`;
}

function commandError(status, code, message) {
  const error = new Error(message);
  error.status = status;
  error.code = code;
  return error;
}

function validIdempotencyKey(key) {
  return typeof key === 'string' && /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(key);
}

function validDate(date) {
  if (typeof date !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(date)) return false;
  const parsed = new Date(`${date}T00:00:00.000Z`);
  return Number.isFinite(parsed.getTime()) && parsed.toISOString().slice(0, 10) === date;
}

async function createInvoice(pool, installerId, input = {}, { schema = 'public' } = {}) {
  const db = database(schema);
  if (!input || typeof input !== 'object' || Array.isArray(input)) throw commandError(422, 'invalid_body', 'Invoice details are required.');
  const unsupported = Object.keys(input).find((key) => !['quoteVersionId', 'stages', 'idempotencyKey'].includes(key));
  if (unsupported) throw commandError(422, 'unsupported_fields', `Unsupported invoice field: ${unsupported}.`);
  const { quoteVersionId, stages, idempotencyKey } = input;
  if (!quoteVersionId) throw commandError(422, 'invalid_quote', 'An accepted quotation version is required.');
  if (!Array.isArray(stages) || stages.length < 1 || stages.length > 20) throw commandError(422, 'invalid_stages', 'An invoice needs between 1 and 20 payment stages.');
  if (!validIdempotencyKey(idempotencyKey)) throw commandError(400, 'invalid_idempotency_key', 'A UUID Idempotency-Key is required.');
  let stageTotal = 0n;
  const cleanStages = stages.map((stage, index) => {
    if (!stage || typeof stage !== 'object' || Array.isArray(stage)) throw commandError(422, 'invalid_stage', `Stage ${index + 1} must be an object.`);
    const unsupportedStageField = Object.keys(stage).find((key) => !['label', 'amountKobo', 'dueDate'].includes(key));
    if (unsupportedStageField) throw commandError(422, 'unsupported_fields', `Unsupported invoice stage field: ${unsupportedStageField}.`);
    const label = typeof stage?.label === 'string' ? stage.label.trim() : '';
    if (!label || label.length > 80) throw commandError(422, 'invalid_stage_label', `Stage ${index + 1} needs a label of 1–80 characters.`);
    if (!Number.isSafeInteger(stage.amountKobo) || stage.amountKobo <= 0) throw commandError(422, 'invalid_stage_amount', `Stage ${index + 1} must have a positive integer amount in kobo.`);
    if (!validDate(stage.dueDate)) throw commandError(422, 'invalid_due_date', `Stage ${index + 1} needs a valid YYYY-MM-DD due date.`);
    stageTotal += BigInt(stage.amountKobo);
    if (stageTotal > BigInt(Number.MAX_SAFE_INTEGER)) throw commandError(422, 'invalid_stage_total', 'Invoice total exceeds the supported amount range.');
    return { position: index + 1, label, amountKobo: stage.amountKobo, dueDate: stage.dueDate };
  });

  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const claimed = await client.query(
      `INSERT INTO ${db}."command_log" (idempotency_key, installer_id, command, response)
       VALUES ($1, $2, 'invoice.create', NULL) ON CONFLICT (idempotency_key) DO NOTHING RETURNING idempotency_key`,
      [idempotencyKey, installerId]
    );
    if (!claimed.rows.length) {
      const previous = await client.query(
        `SELECT installer_id, command, response FROM ${db}."command_log" WHERE idempotency_key = $1`,
        [idempotencyKey]
      );
      const entry = previous.rows[0];
      if (!entry || entry.installer_id !== installerId || entry.command !== 'invoice.create') {
        throw commandError(409, 'idempotency_conflict', 'This idempotency key is already assigned to another command.');
      }
      if (entry.response == null) throw commandError(409, 'command_incomplete', 'The original invoice command has no saved result. Retry with a new key.');
      await client.query('COMMIT');
      return entry.response;
    }

    const quoteResult = await client.query(
      `SELECT qv.id, qv.total_kobo, qv.accepted_at, q.project_id, q.installer_id
       FROM ${db}."quote_versions" qv JOIN ${db}."quotes" q ON q.id = qv.quote_id
       WHERE qv.id = $1 AND q.installer_id = $2 FOR UPDATE OF qv, q`,
      [quoteVersionId, installerId]
    );
    const quote = quoteResult.rows[0];
    if (!quote) throw commandError(404, 'not_found', 'Quotation version not found.');
    if (!quote.accepted_at) throw commandError(409, 'quote_not_accepted', 'The customer must accept this quotation before an invoice can be issued.');
    const quoteTotal = Number(quote.total_kobo);
    if (!Number.isSafeInteger(quoteTotal) || quoteTotal <= 0 || stageTotal !== BigInt(quoteTotal)) {
      throw commandError(422, 'stage_total_mismatch', 'Invoice stage amounts must add up exactly to the accepted quotation total.');
    }
    const existing = await client.query(`SELECT id FROM ${db}."invoices" WHERE quote_version_id = $1`, [quoteVersionId]);
    if (existing.rows.length) throw commandError(409, 'invoice_exists', 'An invoice already exists for this quotation version.');

    const invoiceNumber = `INV-${new Date().toISOString().slice(0, 10).replaceAll('-', '')}-${randomBytes(6).toString('hex').toUpperCase()}`;
    const invoiceResult = await client.query(
      `INSERT INTO ${db}."invoices" (project_id, installer_id, quote_version_id, number, status, total_kobo, issued_at)
       VALUES ($1, $2, $3, $4, 'issued', $5, now()) RETURNING *`,
      [quote.project_id, installerId, quoteVersionId, invoiceNumber, quoteTotal]
    );
    const invoice = invoiceResult.rows[0];
    const createdStages = [];
    for (const stage of cleanStages) {
      const inserted = await client.query(
        `INSERT INTO ${db}."invoice_stages" (invoice_id, position, label, amount_kobo, due_date, reference_code)
         VALUES ($1, $2, $3, $4, $5, $6) RETURNING *`,
        [invoice.id, stage.position, stage.label, stage.amountKobo, stage.dueDate, `SW-${randomUUID().replaceAll('-', '').slice(0, 20).toUpperCase()}`]
      );
      createdStages.push(inserted.rows[0]);
    }
    const response = snapshotCommandResponse({ invoice, stages: createdStages });
    await client.query(
      `INSERT INTO ${db}."audit_log" (installer_id, actor, action, entity, entity_id, args)
       VALUES ($1, $2, 'invoice.create', 'invoice', $3, $4::jsonb)`,
      [installerId, `installer:${installerId}`, invoice.id, JSON.stringify({ quoteVersionId, stageCount: createdStages.length })]
    );
    await client.query(
      `UPDATE ${db}."command_log" SET response = $2::jsonb WHERE idempotency_key = $1 AND installer_id = $3 AND command = 'invoice.create'`,
      [idempotencyKey, JSON.stringify(response), installerId]
    );
    await client.query('COMMIT');
    return response;
  } catch (error) {
    try { await client.query('ROLLBACK'); } catch {}
    throw error;
  } finally {
    client.release();
  }
}

module.exports = { createInvoice, validDate };
