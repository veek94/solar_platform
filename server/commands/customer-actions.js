const { createHash } = require('node:crypto');

function qualified(schema, table) {
  if (typeof schema !== 'string' || !/^[A-Za-z_][A-Za-z0-9_]{0,62}$/.test(schema)) throw new Error('DATABASE_SCHEMA must be a valid PostgreSQL schema name.');
  if (!/^[a-z_]+$/.test(table)) throw new Error('Invalid database table.');
  return `"${schema}"."${table}"`;
}

function actionError(status, code, message) {
  const error = new Error(message);
  error.status = status;
  error.code = code;
  return error;
}

function hashPortalToken(token) {
  if (typeof token !== 'string' || token.length < 32 || token.length > 512) throw actionError(404, 'not_found', 'Customer link not found.');
  return createHash('sha256').update(token).digest();
}

async function lookupProject(client, schema, tokenHash, { lock = false } = {}) {
  const result = await client.query(
    `SELECT cl.id AS link_id, cl.project_id, p.installer_id, p.status AS project_status
     FROM ${qualified(schema, 'customer_links')} cl
     JOIN ${qualified(schema, 'projects')} p ON p.id = cl.project_id
     WHERE cl.token_hash = $1 AND cl.revoked_at IS NULL AND cl.expires_at > now()
     ${lock ? 'FOR SHARE OF cl, p' : ''}`,
    [tokenHash]
  );
  if (!result.rows[0]) throw actionError(404, 'not_found', 'Customer link not found.');
  return result.rows[0];
}

async function acceptLatestQuote(pool, token, { schema = 'public' } = {}) {
  qualified(schema, 'projects');
  const tokenHash = hashPortalToken(token);
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const context = await lookupProject(client, schema, tokenHash, { lock: true });
    const selected = await client.query(
      `SELECT qv.id, qv.quote_id, qv.version, qv.total_kobo, qv.accepted_at
       FROM ${qualified(schema, 'quotes')} q
       JOIN ${qualified(schema, 'quote_versions')} qv ON qv.quote_id = q.id
       WHERE q.project_id = $1 AND q.installer_id = $2 AND qv.sent_at IS NOT NULL
       ORDER BY qv.version DESC LIMIT 1 FOR UPDATE OF qv`,
      [context.project_id, context.installer_id]
    );
    const quote = selected.rows[0];
    if (!quote) throw actionError(409, 'quote_unavailable', 'There is no sent quotation available to accept.');
    if (quote.accepted_at) {
      await client.query('COMMIT');
      return { quoteVersionId: quote.id, version: quote.version, acceptedAt: quote.accepted_at, alreadyAccepted: true };
    }
    const updated = await client.query(
      `UPDATE ${qualified(schema, 'quote_versions')} SET accepted_at = now()
       WHERE id = $1 AND sent_at IS NOT NULL AND accepted_at IS NULL RETURNING accepted_at`,
      [quote.id]
    );
    if (!updated.rows[0]) throw actionError(409, 'quote_already_changed', 'The quotation acceptance changed concurrently. Refresh and retry.');
    await client.query(
      `UPDATE ${qualified(schema, 'projects')} SET status = 'accepted', updated_at = now()
       WHERE id = $1 AND installer_id = $2 AND status = 'quoted'`,
      [context.project_id, context.installer_id]
    );
    await client.query(
      `INSERT INTO ${qualified(schema, 'messages')} (project_id, sender, body) VALUES ($1, 'customer', 'Accepted the quotation.')`,
      [context.project_id]
    );
    await client.query(
      `INSERT INTO ${qualified(schema, 'events')} (installer_id, name, props)
       VALUES ($1, 'quote_accepted', $2::jsonb)`,
      [context.installer_id, JSON.stringify({ projectId: context.project_id, quoteVersionId: quote.id })]
    );
    await client.query('COMMIT');
    return { quoteVersionId: quote.id, version: quote.version, acceptedAt: updated.rows[0].accepted_at, alreadyAccepted: false };
  } catch (error) {
    try { await client.query('ROLLBACK'); } catch {}
    throw error;
  } finally {
    client.release();
  }
}

async function postCustomerMessage(pool, token, body, { schema = 'public' } = {}) {
  qualified(schema, 'projects');
  const tokenHash = hashPortalToken(token);
  if (typeof body !== 'string' || !body.trim() || body.trim().length > 4000) {
    throw actionError(422, 'invalid_message', 'Message must be 1–4000 characters.');
  }
  const result = await pool.query(
    `INSERT INTO ${qualified(schema, 'messages')} (project_id, sender, body)
     SELECT p.id, 'customer', $2 FROM ${qualified(schema, 'customer_links')} cl
     JOIN ${qualified(schema, 'projects')} p ON p.id = cl.project_id
     WHERE cl.token_hash = $1 AND cl.revoked_at IS NULL AND cl.expires_at > now()
     RETURNING *`,
    [tokenHash, body.trim()]
  );
  if (!result.rows[0]) throw actionError(404, 'not_found', 'Customer link not found.');
  return result.rows[0];
}

async function createTransferNotice(pool, token, { stageId = null, amountKobo, reference, senderName = null } = {}, { schema = 'public' } = {}) {
  qualified(schema, 'projects');
  const tokenHash = hashPortalToken(token);
  const cleanReference = typeof reference === 'string' ? reference.trim() : '';
  const cleanSender = typeof senderName === 'string' ? senderName.trim() : null;
  if (!Number.isSafeInteger(amountKobo) || amountKobo <= 0) throw actionError(422, 'invalid_amount', 'Amount must be a positive integer in kobo.');
  if (!cleanReference || cleanReference.length > 160) throw actionError(422, 'invalid_reference', 'A bank transfer reference of 1–160 characters is required.');
  if (cleanSender && cleanSender.length > 160) throw actionError(422, 'invalid_sender_name', 'Sender name cannot exceed 160 characters.');
  const result = await pool.query(
    `INSERT INTO ${qualified(schema, 'notices')} (project_id, stage_id, amount_kobo, reference, sender_name)
     SELECT p.id, $2, $3, $4, $5
     FROM ${qualified(schema, 'customer_links')} cl
     JOIN ${qualified(schema, 'projects')} p ON p.id = cl.project_id
     WHERE cl.token_hash = $1 AND cl.revoked_at IS NULL AND cl.expires_at > now()
       AND ($2::uuid IS NULL OR EXISTS (
         SELECT 1 FROM ${qualified(schema, 'invoice_stages')} s
         JOIN ${qualified(schema, 'invoices')} i ON i.id = s.invoice_id
         WHERE s.id = $2 AND i.project_id = p.id
       ))
     RETURNING *`,
    [tokenHash, stageId, amountKobo, cleanReference, cleanSender]
  );
  if (!result.rows[0]) throw actionError(404, 'not_found', 'Customer link or invoice stage not found.');
  return result.rows[0];
}

module.exports = { acceptLatestQuote, postCustomerMessage, createTransferNotice, hashPortalToken };
