const PROJECT_TRANSITIONS = Object.freeze({
  survey: ['quoted'],
  quoted: ['accepted', 'survey'],
  accepted: ['installing'],
  installing: ['commissioned'],
  commissioned: ['closed'],
  closed: []
});

function canMove(map, from, to) {
  return map[from]?.includes(to) === true;
}

function projectTable(schema) {
  if (typeof schema !== 'string' || !/^[A-Za-z_][A-Za-z0-9_]{0,62}$/.test(schema)) throw new Error('DATABASE_SCHEMA must be a valid PostgreSQL schema name.');
  return `"${schema}"."projects"`;
}

async function transitionProject(pool, installerId, projectId, expectedVersion, nextStatus, { schema = 'public' } = {}) {
  if (!Number.isInteger(expectedVersion) || expectedVersion < 1) throw new Error('Expected project version is invalid.');
  if (!Object.hasOwn(PROJECT_TRANSITIONS, nextStatus)) throw new Error('Project status is invalid.');
  const table = projectTable(schema);
  const selected = await pool.query(`SELECT status, version FROM ${table} WHERE id = $1 AND installer_id = $2`, [projectId, installerId]);
  const current = selected.rows[0];
  if (!current) return null;
  if (Number(current.version) !== expectedVersion) {
    const error = new Error('The project changed since it was loaded. Refresh and try again.');
    error.status = 409;
    error.code = 'version_conflict';
    error.currentVersion = Number(current.version);
    throw error;
  }
  if (!canMove(PROJECT_TRANSITIONS, current.status, nextStatus)) {
    const error = new Error(`Project cannot move from ${current.status} to ${nextStatus}.`);
    error.status = 409;
    error.code = 'invalid_transition';
    throw error;
  }
  const updated = await pool.query(
    `UPDATE ${table} SET status = $4, version = version + 1, updated_at = now()
     WHERE id = $1 AND installer_id = $2 AND version = $3 RETURNING *`,
    [projectId, installerId, expectedVersion, nextStatus]
  );
  if (updated.rows[0]) return updated.rows[0];
  const latest = await pool.query(`SELECT version FROM ${table} WHERE id = $1 AND installer_id = $2`, [projectId, installerId]);
  if (!latest.rows[0]) return null;
  const error = new Error('The project changed during this update. Refresh and try again.');
  error.status = 409;
  error.code = 'version_conflict';
  error.currentVersion = Number(latest.rows[0].version);
  throw error;
}

module.exports = { PROJECT_TRANSITIONS, canMove, transitionProject };
