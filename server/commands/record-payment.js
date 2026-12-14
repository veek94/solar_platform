const { snapshotCommandResponse } = require('./response-snapshot');

function validSchema(schema) {
  if (typeof schema !== 'string' || !/^[A-Za-z_][A-Za-z0-9_]{0,62}$/.test(schema)) {
    throw new Error('DATABASE_SCHEMA must be a valid PostgreSQL schema name.');
  }
  return `"${schema}"`;
}

function commandError(status, code, message) {
  const error = new Error(message);
  error.status = status;
  error.code = code;
  return error;
}

function koboNumber(value, label) {
  const number = Number(value);
  if (!Number.isSafeInteger(number)) throw new Error(`${label} exceeds the safe integer range.`);
  return number;
}

async function recordPayment(pool, installerId, input = {}, { schema = 'public' } = {}) {
  const db = validSchema(schema);
  if (!input || typeof input !== 'object' || Array.isArray(input)) throw commandError(422, 'invalid_body', 'Payment details are required.');
  const unsupported = Object.keys(input).find((key) => !['stageId', 'amountKobo', 'method', 'idempotencyKey', 'reference'].includes(key));
  if (unsupported) throw commandError(422, 'unsupported_fields', `Unsupported payment field: ${unsupported}.`);
  const { stageId, amountKobo, method, idempotencyKey } = input || {};
  const reference = input?.reference == null ? null : String(input.reference).trim();
  if (!Number.isSafeInteger(amountKobo) || amountKobo <= 0) {
    throw commandError(422, 'invalid_amount', 'Amount must be a positive integer in kobo.');
  }
  if (!['manual_transfer', 'cash'].includes(method)) {
    throw commandError(422, 'invalid_method', 'Provider payments can only be recorded by a verified payment webhook.');
  }
  if (typeof idempotencyKey !== 'string' || !/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(idempotencyKey)) {
    throw commandError(400, 'invalid_idempotency_key', 'A UUID Idempotency-Key is required.');
  }
  if (!stageId) throw commandError(422, 'invalid_stage', 'Invoice stage is required.');
  if (reference !== null && (!reference || reference.length > 160)) {
    throw commandError(422, 'invalid_reference', 'Payment reference must be 1–160 characters.');
  }

  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const claimed = await client.query(
      `INSERT INTO ${db}."command_log" (idempotency_key, installer_id, command, response)
       VALUES ($1, $2, 'payment.record', NULL) ON CONFLICT (idempotency_key) DO NOTHING RETURNING idempotency_key`,
      [idempotencyKey, installerId]
    );
    if (!claimed.rows.length) {
      const previous = await client.query(
        `SELECT installer_id, command, response FROM ${db}."command_log" WHERE idempotency_key = $1`,
        [idempotencyKey]
      );
      const entry = previous.rows[0];
      if (!entry || entry.installer_id !== installerId || entry.command !== 'payment.record') {
        throw commandError(409, 'idempotency_conflict', 'This idempotency key is already assigned to another command.');
      }
      if (entry.response == null) throw commandError(409, 'command_incomplete', 'The original payment command has no saved result. Retry with a new key.');
      await client.query('COMMIT');
      return entry.response;
    }

    const response = snapshotCommandResponse(await recordPaymentWithinTransaction(client, installerId, { stageId, amountKobo, method, reference }, db));
    await client.query(
      `UPDATE ${db}."command_log" SET response = $2::jsonb WHERE idempotency_key = $1 AND installer_id = $3 AND command = 'payment.record'`,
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

async function recordPaymentWithinTransaction(client, installerId, { stageId, amountKobo, method, reference = null }, db) {
  const selected = await client.query(
    `SELECT s.id, s.invoice_id, i.installer_id, i.status AS invoice_status
     FROM ${db}."invoice_stages" s JOIN ${db}."invoices" i ON i.id = s.invoice_id
     WHERE s.id = $1 FOR UPDATE OF s, i`,
    [stageId]
  );
  const stage = selected.rows[0];
  if (!stage || stage.installer_id !== installerId) throw commandError(404, 'not_found', 'Invoice stage not found.');
  if (stage.invoice_status === 'void' || stage.invoice_status === 'draft') throw commandError(409, 'invoice_not_open', 'Invoice is not open for payment.');

  const inserted = await client.query(
    `INSERT INTO ${db}."payments" (stage_id, kind, amount_kobo, method, reference, confirmed_by)
     VALUES ($1, 'receipt', $2, $3, $4, $5)
     ON CONFLICT (stage_id, reference) WHERE reference IS NOT NULL DO NOTHING RETURNING *`,
    [stageId, amountKobo, method, reference, installerId]
  );
  let payment = inserted.rows[0];
  if (!payment && reference !== null) {
    const existing = await client.query(`SELECT * FROM ${db}."payments" WHERE stage_id = $1 AND reference = $2`, [stageId, reference]);
    payment = existing.rows[0];
    if (!payment) throw new Error('Payment reference conflict could not be resolved.');
    if (payment.kind !== 'receipt' || koboNumber(payment.amount_kobo, 'Recorded payment amount') !== amountKobo || payment.method !== method) {
      throw commandError(409, 'reference_conflict', 'This payment reference is already recorded with different details.');
    }
  }

  const balanceResult = await client.query(`SELECT balance_kobo FROM ${db}."stage_balances" WHERE stage_id = $1`, [stageId]);
  if (!balanceResult.rows.length) throw new Error('Payment stage balance was not available.');
  const balanceKobo = koboNumber(balanceResult.rows[0].balance_kobo, 'Stage balance');
  const statusResult = await client.query(
    `SELECT count(*) FILTER (WHERE b.balance_kobo <= 0)::integer AS settled,
            count(*)::integer AS total,
            coalesce(sum(b.paid_kobo), 0)::bigint AS paid
     FROM ${db}."stage_balances" b WHERE b.invoice_id = $1`,
    [stage.invoice_id]
  );
  const totals = statusResult.rows[0];
  const paid = koboNumber(totals.paid, 'Invoice paid total');
  const status = Number(totals.settled) === Number(totals.total) ? 'paid' : paid > 0 ? 'partial' : 'issued';
  await client.query(`UPDATE ${db}."invoices" SET status = $2 WHERE id = $1 AND installer_id = $3 AND status <> 'void'`, [stage.invoice_id, status, installerId]);
  const overpaid = balanceKobo < 0;
  await client.query(
    `INSERT INTO ${db}."audit_log" (installer_id, actor, action, entity, entity_id, args)
     VALUES ($1, $2, 'payment.record', 'payment', $3, $4::jsonb)`,
    [installerId, `installer:${installerId}`, payment.id, JSON.stringify({ amountKobo, method, reference, overpaid })]
  );
  return { payment, balanceKobo, overpaid };
}

async function reversePayment(pool, installerId, input = {}, { schema = 'public' } = {}) {
  const db = validSchema(schema);
  if (!input || typeof input !== 'object' || Array.isArray(input)) throw commandError(422, 'invalid_body', 'Payment reversal details are required.');
  const unsupported = Object.keys(input).find((key) => !['paymentId', 'amountKobo', 'idempotencyKey', 'note'].includes(key));
  if (unsupported) throw commandError(422, 'unsupported_fields', `Unsupported payment reversal field: ${unsupported}.`);
  const { paymentId, amountKobo, idempotencyKey } = input || {};
  const note = input?.note == null ? null : String(input.note).trim();
  if (!paymentId) throw commandError(422, 'invalid_payment', 'The receipt to reverse is required.');
  if (!Number.isSafeInteger(amountKobo) || amountKobo <= 0) throw commandError(422, 'invalid_amount', 'Reversal amount must be a positive integer in kobo.');
  if (note && note.length > 500) throw commandError(422, 'invalid_note', 'Reversal note cannot exceed 500 characters.');
  if (typeof idempotencyKey !== 'string' || !/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(idempotencyKey)) {
    throw commandError(400, 'invalid_idempotency_key', 'A UUID Idempotency-Key is required.');
  }

  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const claimed = await client.query(
      `INSERT INTO ${db}."command_log" (idempotency_key, installer_id, command, response)
       VALUES ($1, $2, 'payment.reverse', NULL) ON CONFLICT (idempotency_key) DO NOTHING RETURNING idempotency_key`,
      [idempotencyKey, installerId]
    );
    if (!claimed.rows.length) {
      const previous = await client.query(
        `SELECT installer_id, command, response FROM ${db}."command_log" WHERE idempotency_key = $1`,
        [idempotencyKey]
      );
      const entry = previous.rows[0];
      if (!entry || entry.installer_id !== installerId || entry.command !== 'payment.reverse') {
        throw commandError(409, 'idempotency_conflict', 'This idempotency key is already assigned to another command.');
      }
      if (entry.response == null) throw commandError(409, 'command_incomplete', 'The original reversal command has no saved result. Retry with a new key.');
      await client.query('COMMIT');
      return entry.response;
    }

    const selected = await client.query(
      `SELECT p.*, s.invoice_id, i.installer_id, i.status AS invoice_status
       FROM ${db}."payments" p
       JOIN ${db}."invoice_stages" s ON s.id = p.stage_id
       JOIN ${db}."invoices" i ON i.id = s.invoice_id
       WHERE p.id = $1 AND p.kind = 'receipt' FOR UPDATE OF p, s, i`,
      [paymentId]
    );
    const original = selected.rows[0];
    if (!original || original.installer_id !== installerId) throw commandError(404, 'not_found', 'Payment not found.');
    if (original.invoice_status === 'void' || original.invoice_status === 'draft') throw commandError(409, 'invoice_not_open', 'Payment on this invoice cannot be reversed.');
    const reversedResult = await client.query(
      `SELECT coalesce(sum(amount_kobo), 0)::bigint AS reversed_kobo FROM ${db}."payments" WHERE reverses_id = $1`,
      [paymentId]
    );
    const remainingKobo = koboNumber(original.amount_kobo, 'Original payment amount') - koboNumber(reversedResult.rows[0].reversed_kobo, 'Reversed payment total');
    if (amountKobo > remainingKobo) {
      throw commandError(409, 'amount_exceeds_remaining', `Reversal exceeds the remaining receipt amount of ${Math.max(0, remainingKobo)} kobo.`);
    }
    const inserted = await client.query(
      `INSERT INTO ${db}."payments" (stage_id, kind, amount_kobo, reverses_id, method, confirmed_by, note)
       VALUES ($1, 'reversal', $2, $3, $4, $5, $6) RETURNING *`,
      [original.stage_id, amountKobo, paymentId, original.method, installerId, note]
    );
    const balanceResult = await client.query(
      `SELECT balance_kobo FROM ${db}."stage_balances" WHERE stage_id = $1`,
      [original.stage_id]
    );
    const balanceKobo = koboNumber(balanceResult.rows[0].balance_kobo, 'Stage balance');
    const statusResult = await client.query(
      `SELECT count(*) FILTER (WHERE b.balance_kobo <= 0)::integer AS settled,
              count(*)::integer AS total,
              coalesce(sum(b.paid_kobo), 0)::bigint AS paid
       FROM ${db}."stage_balances" b WHERE b.invoice_id = $1`,
      [original.invoice_id]
    );
    const totals = statusResult.rows[0];
    const paid = koboNumber(totals.paid, 'Invoice paid total');
    const status = Number(totals.settled) === Number(totals.total) ? 'paid' : paid > 0 ? 'partial' : 'issued';
    await client.query(
      `UPDATE ${db}."invoices" SET status = $2 WHERE id = $1 AND installer_id = $3 AND status <> 'void'`,
      [original.invoice_id, status, installerId]
    );
    const response = snapshotCommandResponse({ payment: inserted.rows[0], balanceKobo, overpaid: balanceKobo < 0 });
    await client.query(
      `INSERT INTO ${db}."audit_log" (installer_id, actor, action, entity, entity_id, args)
       VALUES ($1, $2, 'payment.reverse', 'payment', $3, $4::jsonb)`,
      [installerId, `installer:${installerId}`, inserted.rows[0].id, JSON.stringify({ originalPaymentId: paymentId, amountKobo, note })]
    );
    await client.query(
      `UPDATE ${db}."command_log" SET response = $2::jsonb WHERE idempotency_key = $1 AND installer_id = $3 AND command = 'payment.reverse'`,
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

module.exports = { recordPayment, reversePayment, recordPaymentWithinTransaction, validSchema, commandError };
