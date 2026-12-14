const { recordPaymentWithinTransaction, validSchema, commandError } = require('./record-payment');
const { snapshotCommandResponse } = require('./response-snapshot');

function validIdempotencyKey(key) {
  return typeof key === 'string' && /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(key);
}

async function resolveTransferNotice(pool, installerId, input = {}, { schema = 'public' } = {}) {
  const db = validSchema(schema);
  if (!input || typeof input !== 'object' || Array.isArray(input)) throw commandError(422, 'invalid_body', 'Transfer notice decision is required.');
  const unsupported = Object.keys(input).find((key) => !['noticeId', 'decision', 'idempotencyKey'].includes(key));
  if (unsupported) throw commandError(422, 'unsupported_fields', `Unsupported transfer notice field: ${unsupported}.`);
  const { noticeId, decision, idempotencyKey } = input || {};
  if (!noticeId) throw commandError(422, 'invalid_notice', 'A transfer notice is required.');
  if (!['accepted', 'rejected'].includes(decision)) throw commandError(422, 'invalid_decision', 'Choose whether to accept or reject the transfer notice.');
  if (!validIdempotencyKey(idempotencyKey)) throw commandError(400, 'invalid_idempotency_key', 'A UUID Idempotency-Key is required.');

  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const claimed = await client.query(
      `INSERT INTO ${db}."command_log" (idempotency_key, installer_id, command, response)
       VALUES ($1, $2, 'notice.resolve', NULL) ON CONFLICT (idempotency_key) DO NOTHING RETURNING idempotency_key`,
      [idempotencyKey, installerId]
    );
    if (!claimed.rows.length) {
      const previous = await client.query(
        `SELECT installer_id, command, response FROM ${db}."command_log" WHERE idempotency_key = $1`,
        [idempotencyKey]
      );
      const entry = previous.rows[0];
      if (!entry || entry.installer_id !== installerId || entry.command !== 'notice.resolve') {
        throw commandError(409, 'idempotency_conflict', 'This idempotency key is already assigned to another command.');
      }
      if (entry.response == null) throw commandError(409, 'command_incomplete', 'The original notice decision has no saved result. Retry with a new key.');
      await client.query('COMMIT');
      return entry.response;
    }

    const selected = await client.query(
      `SELECT n.*, p.installer_id, p.id AS owned_project_id
       FROM ${db}."notices" n JOIN ${db}."projects" p ON p.id = n.project_id
       WHERE n.id = $1 AND p.installer_id = $2 FOR UPDATE OF n, p`,
      [noticeId, installerId]
    );
    const notice = selected.rows[0];
    if (!notice) throw commandError(404, 'not_found', 'Transfer notice not found.');
    if (notice.status !== 'pending') throw commandError(409, 'notice_already_resolved', 'This transfer notice has already been resolved.');

    let paymentResult = null;
    if (decision === 'accepted') {
      const stageId = notice.stage_id;
      const amountKobo = Number(notice.amount_kobo);
      const reference = notice.reference == null ? null : String(notice.reference).trim();
      if (!stageId || !Number.isSafeInteger(amountKobo) || amountKobo <= 0) {
        throw commandError(422, 'notice_payment_details_missing', 'This transfer notice does not include a valid invoice stage and amount.');
      }
      if (!reference || reference.length > 160) {
        throw commandError(422, 'notice_reference_missing', 'Add a valid transfer reference before accepting this notice.');
      }
      const stageResult = await client.query(
        `SELECT s.id FROM ${db}."invoice_stages" s JOIN ${db}."invoices" i ON i.id = s.invoice_id
         WHERE s.id = $1 AND i.project_id = $2 FOR UPDATE OF s, i`,
        [stageId, notice.owned_project_id]
      );
      if (!stageResult.rows.length) throw commandError(409, 'notice_stage_mismatch', 'The transfer notice stage does not belong to this project.');
      paymentResult = await recordPaymentWithinTransaction(client, installerId, {
        stageId,
        amountKobo,
        method: 'manual_transfer',
        reference
      }, db);
    }

    const update = await client.query(
      `UPDATE ${db}."notices" SET status = $2, payment_id = $3, resolved_at = now()
       WHERE id = $1 AND status = 'pending' RETURNING *`,
      [noticeId, decision, paymentResult?.payment.id || null]
    );
    if (!update.rows.length) throw commandError(409, 'notice_already_resolved', 'This transfer notice has already been resolved.');
    const response = snapshotCommandResponse({ notice: update.rows[0], ...(paymentResult ? { payment: paymentResult.payment, balanceKobo: paymentResult.balanceKobo, overpaid: paymentResult.overpaid } : {}) });
    await client.query(
      `INSERT INTO ${db}."audit_log" (installer_id, actor, action, entity, entity_id, args)
       VALUES ($1, $2, 'notice.resolve', 'notice', $3, $4::jsonb)`,
      [installerId, `installer:${installerId}`, noticeId, JSON.stringify({ decision, paymentId: paymentResult?.payment.id || null })]
    );
    await client.query(
      `UPDATE ${db}."command_log" SET response = $2::jsonb WHERE idempotency_key = $1 AND installer_id = $3 AND command = 'notice.resolve'`,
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

module.exports = { resolveTransferNotice, validIdempotencyKey };
