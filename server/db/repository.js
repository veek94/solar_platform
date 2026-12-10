const { createHash } = require('node:crypto');

function identifier(value) {
  if (typeof value !== 'string' || !/^[A-Za-z_][A-Za-z0-9_]{0,62}$/.test(value)) {
    throw new Error('DATABASE_SCHEMA must be a valid PostgreSQL schema name.');
  }
  return `"${value}"`;
}

class VersionConflictError extends Error {
  constructor(currentVersion) {
    super('The project changed since it was loaded. Refresh and apply your edits again.');
    this.name = 'VersionConflictError';
    this.status = 409;
    this.currentVersion = currentVersion;
  }
}

class PostgresRepository {
  constructor({ pool, schema = 'public' }) {
    if (!pool || typeof pool.query !== 'function') throw new Error('A PostgreSQL pool is required.');
    this.pool = pool;
    this.schema = identifier(schema);
  }

  table(name) {
    if (!/^[a-z_]+$/.test(name)) throw new Error('Invalid repository table.');
    return `${this.schema}."${name}"`;
  }

  async getProject(installerId, projectId) {
    const result = await this.pool.query(
      `SELECT * FROM ${this.table('projects')} WHERE id = $1 AND installer_id = $2`,
      [projectId, installerId]
    );
    return result.rows[0] || null;
  }

  async listProjects(installerId, { limit = 50, offset = 0 } = {}) {
    const safeLimit = Math.max(1, Math.min(100, Math.trunc(Number(limit) || 50)));
    const safeOffset = Math.max(0, Math.trunc(Number(offset) || 0));
    const result = await this.pool.query(
      `SELECT * FROM ${this.table('projects')} WHERE installer_id = $1 ORDER BY updated_at DESC, id LIMIT $2 OFFSET $3`,
      [installerId, safeLimit, safeOffset]
    );
    return result.rows;
  }

  async updateProject(installerId, projectId, expectedVersion, patch) {
    const allowed = new Set([
      'title', 'status', 'state_code', 'city', 'building_type', 'load_mode',
      'backup_start', 'backup_end', 'chemistry', 'load_profile', 'aggregate_daily_wh',
      'aggregate_running_w', 'aggregate_surge_extra_w', 'off_grid', 'psh_design',
      'psh_source', 'cable_length_m'
    ]);
    const entries = Object.entries(patch || {});
    if (entries.some(([key]) => !allowed.has(key))) throw new Error('Project update contains unsupported fields.');
    if (!Number.isInteger(expectedVersion) || expectedVersion < 1) throw new Error('Expected project version is invalid.');
    if (!entries.length) return this.getProject(installerId, projectId);
    const params = [projectId, installerId, expectedVersion];
    const assignments = entries.map(([key, value], index) => {
      params.push(value);
      return `"${key}" = $${index + 4}`;
    });
    const updated = await this.pool.query(
      `UPDATE ${this.table('projects')} SET ${assignments.join(', ')}, version = version + 1, updated_at = now() WHERE id = $1 AND installer_id = $2 AND version = $3 RETURNING *`,
      params
    );
    if (updated.rows[0]) return updated.rows[0];
    const current = await this.pool.query(
      `SELECT version FROM ${this.table('projects')} WHERE id = $1 AND installer_id = $2`,
      [projectId, installerId]
    );
    if (!current.rows.length) return null;
    throw new VersionConflictError(Number(current.rows[0].version));
  }

  async appendInstallerMessage(installerId, projectId, body) {
    if (typeof body !== 'string' || !body.trim() || body.length > 4000) throw new Error('Message must be 1–4000 characters.');
    const result = await this.pool.query(
      `INSERT INTO ${this.table('messages')} (project_id, sender, body)
       SELECT p.id, 'installer', $3 FROM ${this.table('projects')} p
       WHERE p.id = $1 AND p.installer_id = $2 RETURNING *`,
      [projectId, installerId, body.trim()]
    );
    return result.rows[0] || null;
  }

  async listCatalog(installerId, { kind = null, limit = 100, offset = 0 } = {}) {
    const safeLimit = Math.max(1, Math.min(200, Math.trunc(Number(limit) || 100)));
    const safeOffset = Math.max(0, Math.trunc(Number(offset) || 0));
    const params = [installerId];
    let filter = '';
    if (kind) { params.push(kind); filter = ' AND kind = $2'; }
    params.push(safeLimit, safeOffset);
    const limitParam = params.length - 1;
    const result = await this.pool.query(
      `SELECT * FROM ${this.table('catalog_items')} WHERE installer_id = $1 AND active${filter} ORDER BY kind, name, id LIMIT $${limitParam} OFFSET $${limitParam + 1}`,
      params
    );
    return result.rows;
  }

  async findCustomerLink(token) {
    if (typeof token !== 'string' || token.length < 16 || token.length > 512) return null;
    const tokenHash = createHash('sha256').update(token).digest();
    const result = await this.pool.query(
      `SELECT cl.id AS link_id, cl.project_id, p.installer_id, cl.expires_at
       FROM ${this.table('customer_links')} cl
       JOIN ${this.table('projects')} p ON p.id = cl.project_id
       WHERE cl.token_hash = $1 AND cl.revoked_at IS NULL AND cl.expires_at > now()`,
      [tokenHash]
    );
    return result.rows[0] || null;
  }
}

module.exports = { PostgresRepository, VersionConflictError };
