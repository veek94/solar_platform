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

async function recordPayment(pool, installerId, input, { schema = 'public' } = {}) {
  const db = validSchema(schema);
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

    const selected = await client.query(
      `SELECT s.id, s.invoice_id, i.installer_id, i.status AS invoice_status
       FROM ${db}."invoice_stages" s JOIN ${db}."invoices" i ON i.id = s.invoice_id
       WHERE s.id = $1 FOR UPDATE OF s, i`,
      [stageId]
    );
    const stage = selected.rows[0];
    if (!stage || stage.installer_id !== installerId) throw commandError(404, 'not_found', 'Invoice stage not found.');
    if (stage.invoice_status === 'void' || stage.invoice_status === 'draft') {
      throw commandError(409, 'invoice_not_open', 'Invoice is not open for payment.');
    }

    let inserted = await client.query(
      `INSERT INTO ${db}."payments" (stage_id, kind, amount_kobo, method, reference, confirmed_by)
       VALUES ($1, 'receipt', $2, $3, $4, $5)
       ON CONFLICT (stage_id, reference) WHERE reference IS NOT NULL DO NOTHING RETURNING *`,
      [stageId, amountKobo, method, reference, installerId]
    );
    let payment = inserted.rows[0];
    if (!payment && reference !== null) {
      const existing = await client.query(
        `SELECT * FROM ${db}."payments" WHERE stage_id = $1 AND reference = $2`,
        [stageId, reference]
      );
      payment = existing.rows[0];
      if (!payment) throw new Error('Payment reference conflict could not be resolved.');
      if (payment.kind !== 'receipt' || koboNumber(payment.amount_kobo, 'Recorded payment amount') !== amountKobo || payment.method !== method) {
        throw commandError(409, 'reference_conflict', 'This payment reference is already recorded with different details.');
      }
    }

    const balanceResult = await client.query(
      `SELECT balance_kobo FROM ${db}."stage_balances" WHERE stage_id = $1`,
      [stageId]
    );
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
    await client.query(
      `UPDATE ${db}."invoices" SET status = $2 WHERE id = $1 AND installer_id = $3 AND status <> 'void'`,
      [stage.invoice_id, status, installerId]
    );
    const overpaid = balanceKobo < 0;
    await client.query(
      `INSERT INTO ${db}."audit_log" (installer_id, actor, action, entity, entity_id, args)
       VALUES ($1, $2, 'payment.record', 'payment', $3, $4::jsonb)`,
      [installerId, `installer:${installerId}`, payment.id, JSON.stringify({ amountKobo, method, reference, overpaid })]
    );
    const response = { payment, balanceKobo, overpaid };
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

module.exports = { recordPayment };
