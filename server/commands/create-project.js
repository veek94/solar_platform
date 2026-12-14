const { canCreateProject, ACTIVE_STATUSES } = require('../../shared/utils');
const { validSchema, commandError } = require('./record-payment');
const { snapshotCommandResponse } = require('./response-snapshot');

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const IDEMPOTENCY_KEY = UUID;
const ALLOWED_FIELDS = new Set(['customerId', 'title', 'city', 'stateCode', 'buildingType', 'loadMode', 'idempotencyKey']);

async function createProject(pool, installerId, input, { schema = 'public' } = {}) {
  const db = validSchema(schema);
  if (!UUID.test(String(installerId || ''))) throw commandError(401, 'unauthenticated', 'A valid installer session is required.');
  if (!input || typeof input !== 'object' || Array.isArray(input)) throw commandError(422, 'invalid_body', 'Project details are required.');
  const unknown = Object.keys(input).filter((key) => !ALLOWED_FIELDS.has(key));
  if (unknown.length) throw commandError(422, 'unsupported_fields', `Unsupported project field: ${unknown[0]}.`);
  const { customerId, title, city = null, stateCode = null, buildingType = null, loadMode = 'detailed', idempotencyKey } = input;
  if (!UUID.test(String(customerId || ''))) throw commandError(422, 'invalid_customer', 'Choose a valid customer.');
  if (typeof title !== 'string' || !title.trim() || title.trim().length > 160) throw commandError(422, 'invalid_title', 'Project title must be 1–160 characters.');
  for (const [label, value, max] of [['City', city, 100], ['State code', stateCode, 12], ['Building type', buildingType, 60]]) {
    if (value !== null && (typeof value !== 'string' || value.trim().length > max)) throw commandError(422, 'invalid_project_details', `${label} must be at most ${max} characters.`);
  }
  if (!['detailed', 'aggregate'].includes(loadMode)) throw commandError(422, 'invalid_load_mode', 'Choose detailed or aggregate survey mode.');
  if (!IDEMPOTENCY_KEY.test(String(idempotencyKey || ''))) throw commandError(400, 'invalid_idempotency_key', 'A UUID Idempotency-Key is required.');

  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const claimed = await client.query(
      `INSERT INTO ${db}."command_log" (idempotency_key, installer_id, command, response)
       VALUES ($1, $2, 'project.create', NULL) ON CONFLICT (idempotency_key) DO NOTHING RETURNING idempotency_key`,
      [idempotencyKey, installerId]
    );
    if (!claimed.rows.length) {
      const previous = await client.query(`SELECT installer_id, command, response FROM ${db}."command_log" WHERE idempotency_key = $1`, [idempotencyKey]);
      const entry = previous.rows[0];
      if (!entry || entry.installer_id !== installerId || entry.command !== 'project.create') throw commandError(409, 'idempotency_conflict', 'This idempotency key is already assigned to another command.');
      if (entry.response == null) throw commandError(409, 'command_incomplete', 'The original project command has no saved result. Retry with a new key.');
      await client.query('COMMIT');
      return entry.response;
    }

    const installerResult = await client.query(`SELECT id, plan FROM ${db}."installers" WHERE id = $1 FOR UPDATE`, [installerId]);
    const installer = installerResult.rows[0];
    if (!installer) throw commandError(404, 'not_found', 'Installer account not found.');
    const activeResult = await client.query(
      `SELECT count(*)::integer AS count FROM ${db}."projects" WHERE installer_id = $1 AND status = ANY($2::project_status_t[])`,
      [installerId, ACTIVE_STATUSES]
    );
    const limit = canCreateProject(installer.plan, Number(activeResult.rows[0].count));
    if (!limit.allowed) throw commandError(402, 'plan_limit', 'Your Free plan allows up to 3 active projects. Close or complete a project, or upgrade your plan to create another.');

    const inserted = await client.query(
      `INSERT INTO ${db}."projects" (installer_id, customer_id, title, city, state_code, building_type, load_mode)
       SELECT $1, c.id, $3, $4, $5, $6, $7 FROM ${db}."customers" c
       WHERE c.id = $2 AND c.installer_id = $1 RETURNING *`,
      [installerId, customerId, title.trim(), city?.trim() || null, stateCode?.trim() || null, buildingType?.trim() || null, loadMode]
    );
    if (!inserted.rows.length) throw commandError(404, 'customer_not_found', 'Customer not found.');
    const project = inserted.rows[0];
    const response = snapshotCommandResponse({ project });
    await client.query(
      `INSERT INTO ${db}."audit_log" (installer_id, actor, action, entity, entity_id, args)
       VALUES ($1, $2, 'project.create', 'project', $3, $4::jsonb)`,
      [installerId, `installer:${installerId}`, project.id, JSON.stringify({ customerId, loadMode })]
    );
    await client.query(
      `UPDATE ${db}."command_log" SET response = $2::jsonb WHERE idempotency_key = $1 AND installer_id = $3 AND command = 'project.create'`,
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

module.exports = { createProject, ALLOWED_FIELDS };
