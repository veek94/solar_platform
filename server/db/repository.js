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

function normalizeAppliances(appliances) {
  if (!Array.isArray(appliances) || appliances.length > 250) {
    throw new Error('Appliances must be an array with no more than 250 items.');
  }
  const allowed = new Set([
    'name', 'category', 'qty', 'watts', 'useFactor', 'dutyCycle',
    'isMotor', 'surgeMult', 'hoursPerDay', 'hoursInWindow'
  ]);
  const numberInRange = (value, min, max, label) => {
    if (typeof value !== 'number' || !Number.isFinite(value) || value < min || value > max) throw new Error(`${label} is invalid.`);
    return value;
  };
  return appliances.map((appliance) => {
    if (!appliance || typeof appliance !== 'object' || Array.isArray(appliance)) throw new Error('Each appliance must be an object.');
    if (Object.keys(appliance).some((key) => !allowed.has(key))) throw new Error('Appliance contains unsupported fields.');
    const name = typeof appliance.name === 'string' ? appliance.name.trim() : '';
    if (!name || name.length > 160) throw new Error('Appliance name must be 1–160 characters.');
    if (appliance.category != null && typeof appliance.category !== 'string') throw new Error('Appliance category is invalid.');
    const category = appliance.category == null ? null : appliance.category.trim();
    if (category !== null && category.length > 60) throw new Error('Appliance category must be at most 60 characters.');
    const qty = appliance.qty;
    if (!Number.isInteger(qty) || qty < 1 || qty > 10000) throw new Error('Appliance quantity is invalid.');
    if (appliance.isMotor != null && typeof appliance.isMotor !== 'boolean') throw new Error('Appliance motor flag is invalid.');
    const isMotor = appliance.isMotor === true;
    const surgeMult = appliance.surgeMult == null ? null : numberInRange(appliance.surgeMult, 1, 100, 'Appliance surge multiplier');
    if (isMotor && surgeMult === null) throw new Error('Motor appliances require a surge multiplier.');
    return {
      name,
      category: category || null,
      qty,
      watts: numberInRange(appliance.watts, 0, 100000000, 'Appliance watts'),
      useFactor: numberInRange(appliance.useFactor ?? 1, 0, 1, 'Appliance use factor'),
      dutyCycle: numberInRange(appliance.dutyCycle ?? 1, 0, 1, 'Appliance duty cycle'),
      isMotor,
      surgeMult,
      hoursPerDay: numberInRange(appliance.hoursPerDay, 0, 24, 'Appliance daily-use hours'),
      hoursInWindow: numberInRange(appliance.hoursInWindow, 0, 24, 'Appliance backup hours')
    };
  });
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

  async listProjectAppliances(installerId, projectId) {
    const result = await this.pool.query(
      `SELECT a.* FROM ${this.table('project_appliances')} a
       JOIN ${this.table('projects')} p ON p.id = a.project_id
       WHERE p.id = $1 AND p.installer_id = $2
       ORDER BY a.position, a.id`,
      [projectId, installerId]
    );
    return result.rows;
  }

  async replaceProjectAppliances(installerId, projectId, expectedVersion, appliances) {
    if (!Number.isInteger(expectedVersion) || expectedVersion < 1) throw new Error('Expected project version is invalid.');
    const normalized = normalizeAppliances(appliances);
    const client = await this.pool.connect();
    try {
      await client.query('BEGIN');
      const updated = await client.query(
        `UPDATE ${this.table('projects')} SET version = version + 1, updated_at = now()
         WHERE id = $1 AND installer_id = $2 AND version = $3 RETURNING id, version`,
        [projectId, installerId, expectedVersion]
      );
      if (!updated.rows.length) {
        const current = await client.query(
          `SELECT version FROM ${this.table('projects')} WHERE id = $1 AND installer_id = $2`,
          [projectId, installerId]
        );
        if (!current.rows.length) {
          await client.query('ROLLBACK');
          return null;
        }
        throw new VersionConflictError(Number(current.rows[0].version));
      }

      await client.query(`DELETE FROM ${this.table('project_appliances')} WHERE project_id = $1`, [projectId]);
      const rows = [];
      for (const [position, appliance] of normalized.entries()) {
        const inserted = await client.query(
          `INSERT INTO ${this.table('project_appliances')}
           (project_id, position, name, category, qty, watts, use_factor, duty_cycle, is_motor, surge_mult, hours_per_day, hours_in_window)
           VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12) RETURNING *`,
          [projectId, position, appliance.name, appliance.category, appliance.qty, appliance.watts,
            appliance.useFactor, appliance.dutyCycle, appliance.isMotor, appliance.surgeMult,
            appliance.hoursPerDay, appliance.hoursInWindow]
        );
        if (inserted.rows[0]) rows.push(inserted.rows[0]);
      }
      await client.query('COMMIT');
      return { projectVersion: Number(updated.rows[0].version), appliances: rows };
    } catch (error) {
      try { await client.query('ROLLBACK'); } catch {}
      throw error;
    } finally {
      client.release();
    }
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

module.exports = { PostgresRepository, VersionConflictError, normalizeAppliances };
