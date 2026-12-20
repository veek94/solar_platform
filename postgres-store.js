const fs = require('node:fs');
const path = require('node:path');
const { Pool } = require('pg');
const { encodeStore, decodeStore } = require('./store-crypto');
const { DEFAULT_PRICING } = require('./server/plan-billing');

const tableName = 'sunwise_workspace_state';

function validateStore(data) {
  if (!data || !Array.isArray(data.installers) || !Array.isArray(data.sessions)) {
    throw new Error('Workspace data has an invalid structure.');
  }
  return data;
}

function databaseConfig(databaseUrl, { production, schema, caFile, tlsMode = 'verify-full' }) {
  // pg-protocol versions currently used by node-postgres are vulnerable to
  // NUL-byte injection in startup parameters. Connection URLs are deployment
  // secrets, but reject encoded and literal NULs before URL parsing can normalize them.
  if (typeof databaseUrl !== 'string' || /(?:\u0000|%00)/i.test(databaseUrl)) {
    throw new Error('DATABASE_URL must not contain NUL bytes.');
  }
  let url;
  try { url = new URL(databaseUrl); }
  catch { throw new Error('DATABASE_URL must be a valid PostgreSQL connection URL.'); }
  if (!['postgres:', 'postgresql:'].includes(url.protocol)) {
    throw new Error('DATABASE_URL must use the postgres:// or postgresql:// scheme.');
  }
  if (!/^[A-Za-z_][A-Za-z0-9_]{0,62}$/.test(schema)) {
    throw new Error('DATABASE_SCHEMA must be a valid PostgreSQL schema name.');
  }

  let ssl;
  if (production) {
    if (url.searchParams.get('sslmode')?.toLowerCase() === 'disable') {
      throw new Error('Production database connections must use TLS.');
    }
    if (!['verify-full', 'require'].includes(tlsMode)) {
      throw new Error('DATABASE_SSL_MODE must be verify-full or require in production.');
    }
    const rootCertPath = url.searchParams.get('sslrootcert') || caFile;
    const certificatePath = url.searchParams.get('sslcert');
    const privateKeyPath = url.searchParams.get('sslkey');
    if ((certificatePath && !privateKeyPath) || (!certificatePath && privateKeyPath)) {
      throw new Error('Provide both sslcert and sslkey for client-certificate authentication.');
    }
    ssl = { rejectUnauthorized: tlsMode === 'verify-full' };
    if (rootCertPath) ssl.ca = fs.readFileSync(path.resolve(rootCertPath), 'utf8');
    if (certificatePath) ssl.cert = fs.readFileSync(path.resolve(certificatePath), 'utf8');
    if (privateKeyPath) ssl.key = fs.readFileSync(path.resolve(privateKeyPath), 'utf8');

    // node-postgres lets SSL query parameters replace the explicit TLS settings.
    // Read them above, then remove them so only our explicit TLS policy applies.
    for (const parameter of ['sslmode', 'sslrootcert', 'sslcert', 'sslkey']) url.searchParams.delete(parameter);
  }

  return {
    connectionString: url.toString(),
    ...(ssl ? { ssl } : {}),
    max: 10,
    connectionTimeoutMillis: 5000,
    idleTimeoutMillis: 30000,
    statement_timeout: 15000,
    lock_timeout: 10000,
    idle_in_transaction_session_timeout: 20000,
    query_timeout: 20000,
    allowExitOnIdle: false
  };
}

class PostgresStore {
  constructor({ databaseUrl, key, production = false, schema = 'public', caFile = '', tlsMode = 'verify-full' }) {
    if (!databaseUrl) throw new Error('DATABASE_URL is required for PostgreSQL storage.');
    if (!key) throw new Error('DATA_ENCRYPTION_KEY is required for PostgreSQL storage.');
    this.key = key;
    this.schema = schema;
    this.table = `"${schema}"."${tableName}"`;
    this.mediaTable = `"${schema}"."sunwise_project_media"`;
    this.configTable = `"${schema}"."config"`;
    this.configCache = new Map();
    this.pool = new Pool(databaseConfig(databaseUrl, { production, schema, caFile, tlsMode }));
    this.pool.on('error', () => console.error('Unexpected idle PostgreSQL connection error.'));
  }

  async ensureTable() {
    await this.pool.query(`CREATE SCHEMA IF NOT EXISTS "${this.schema}"`);
    await this.pool.query(`
      CREATE TABLE IF NOT EXISTS ${this.table} (
        id SMALLINT PRIMARY KEY CHECK (id = 1),
        payload TEXT NOT NULL,
        updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
      )
    `);
    await this.pool.query(`
      CREATE TABLE IF NOT EXISTS ${this.mediaTable} (
        id UUID PRIMARY KEY,
        installer_id UUID NOT NULL,
        project_id TEXT NOT NULL,
        payload TEXT NOT NULL,
        created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
      )
    `);
    await this.pool.query(`CREATE INDEX IF NOT EXISTS sunwise_project_media_owner_idx ON ${this.mediaTable} (installer_id, project_id)`);
    await this.pool.query(`
      CREATE TABLE IF NOT EXISTS ${this.configTable} (
        key text PRIMARY KEY,
        value jsonb NOT NULL,
        updated_at timestamptz NOT NULL DEFAULT NOW()
      )
    `);
    await this.pool.query(
      `INSERT INTO ${this.configTable} (key, value) VALUES ('pricing', $1::jsonb) ON CONFLICT (key) DO NOTHING`,
      [JSON.stringify(DEFAULT_PRICING)]
    );
  }

  async getConfig(key) {
    await this.ensureTable();
    const cached = this.configCache.get(key);
    if (cached && cached.expiresAt > Date.now()) return structuredClone(cached.value);
    const result = await this.pool.query(`SELECT value FROM ${this.configTable} WHERE key = $1`, [key]);
    if (!result.rows.length) return null;
    const value = typeof result.rows[0].value === 'string' ? JSON.parse(result.rows[0].value) : result.rows[0].value;
    this.configCache.set(key, { value, expiresAt: Date.now() + 60_000 });
    return structuredClone(value);
  }

  async setConfig(key, value) {
    await this.ensureTable();
    await this.pool.query(
      `INSERT INTO ${this.configTable} (key, value) VALUES ($1, $2::jsonb)
       ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, updated_at = NOW()`,
      [key, JSON.stringify(value)]
    );
    this.configCache.set(key, { value: structuredClone(value), expiresAt: Date.now() + 60_000 });
  }

  async setConfigWithAudit(key, value, auditRecord) {
    await this.ensureTable();
    const client = await this.pool.connect();
    try {
      await client.query('BEGIN');
      const current = await client.query(`SELECT payload FROM ${this.table} WHERE id = 1 FOR UPDATE`);
      if (!current.rows.length) throw new Error('PostgreSQL workspace state is missing.');
      const data = validateStore(decodeStore(current.rows[0].payload, this.key, { requireEncryption: true }));
      data.platformAdminAudit = Array.isArray(data.platformAdminAudit) ? data.platformAdminAudit : [];
      data.platformAdminAudit.push(auditRecord);
      if (data.platformAdminAudit.length > 10000) data.platformAdminAudit.splice(0, data.platformAdminAudit.length - 10000);
      await client.query(
        `UPDATE ${this.table} SET payload = $1, updated_at = NOW() WHERE id = 1`,
        [encodeStore(data, this.key).toString('utf8')]
      );
      await client.query(
        `INSERT INTO ${this.configTable} (key, value) VALUES ($1, $2::jsonb)
         ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, updated_at = NOW()`,
        [key, JSON.stringify(value)]
      );
      await client.query('COMMIT');
      this.configCache.set(key, { value: structuredClone(value), expiresAt: Date.now() + 60_000 });
    } catch (error) {
      try { await client.query('ROLLBACK'); } catch {}
      throw error;
    } finally {
      client.release();
    }
  }

  async saveProjectMedia({ id, installerId, projectId, payload }) {
    await this.ensureTable();
    await this.pool.query(
      `INSERT INTO ${this.mediaTable} (id, installer_id, project_id, payload) VALUES ($1, $2, $3, $4)`,
      [id, installerId, projectId, payload]
    );
  }

  async readProjectMedia({ id, installerId, projectId }) {
    await this.ensureTable();
    const result = await this.pool.query(
      `SELECT payload FROM ${this.mediaTable} WHERE id = $1 AND installer_id = $2 AND project_id = $3`,
      [id, installerId, projectId]
    );
    return result.rows[0]?.payload || null;
  }

  async deleteProjectMedia({ id, installerId, projectId }) {
    await this.ensureTable();
    await this.pool.query(
      `DELETE FROM ${this.mediaTable} WHERE id = $1 AND installer_id = $2 AND project_id = $3`,
      [id, installerId, projectId]
    );
  }

  async deleteProjectMediaForProject({ installerId, projectId }) {
    await this.ensureTable();
    await this.pool.query(
      `DELETE FROM ${this.mediaTable} WHERE installer_id = $1 AND project_id = $2`,
      [installerId, projectId]
    );
  }

  async deleteProjectMediaForInstallers(installerIds) {
    await this.ensureTable();
    const ids = [...new Set((Array.isArray(installerIds) ? installerIds : []).filter(id => /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(String(id))))];
    if (!ids.length) return 0;
    const result = await this.pool.query(`DELETE FROM ${this.mediaTable} WHERE installer_id = ANY($1::uuid[])`, [ids]);
    return result.rowCount || 0;
  }

  async countProjectMediaForInstaller(installerId) {
    await this.ensureTable();
    const result = await this.pool.query(
      `SELECT COUNT(*)::integer AS count FROM ${this.mediaTable} WHERE installer_id = $1`,
      [installerId]
    );
    return result.rows[0]?.count || 0;
  }

  async initialize() {
    await this.ensureTable();
    const snapshot = await this.pool.query(`SELECT EXISTS (SELECT 1 FROM ${this.table} WHERE id = 1) AS present`);
    if (snapshot.rows[0]?.present !== true) {
      const normalizedTable = await this.pool.query(
        'SELECT to_regclass($1) IS NOT NULL AS available',
        [`"${this.schema}"."installers"`]
      );
      if (normalizedTable.rows[0]?.available === true) {
        const normalizedRows = await this.pool.query(`SELECT EXISTS (SELECT 1 FROM "${this.schema}"."installers") AS present`);
        if (normalizedRows.rows[0]?.present === true) {
          throw new Error('PostgreSQL contains normalized installer data but no workspace snapshot; refusing to seed an empty workspace. Complete the reviewed relational cutover or restore the matching snapshot.');
        }
      }
    }
    await this.pool.query(
      `INSERT INTO ${this.table} (id, payload) VALUES (1, $1) ON CONFLICT (id) DO NOTHING`,
      [encodeStore({ installers: [], sessions: [] }, this.key).toString('utf8')]
    );
    await this.read();
  }

  async readEncryptedSnapshot() {
    const result = await this.pool.query(`SELECT payload FROM ${this.table} WHERE id = 1`);
    if (!result.rows.length) throw new Error('PostgreSQL workspace state is missing; refusing to export a source snapshot.');
    const payload = result.rows[0].payload;
    let data;
    try { data = decodeStore(payload, this.key, { requireEncryption: true }); }
    catch (error) { throw new Error(`Could not authenticate encrypted PostgreSQL workspace data: ${error.message}`); }
    validateStore(data);
    return payload;
  }

  async read() {
    const result = await this.pool.query(`SELECT payload FROM ${this.table} WHERE id = 1`);
    if (!result.rows.length) throw new Error('PostgreSQL workspace state is missing; migrate or initialize the database.');
    let data;
    try { data = decodeStore(result.rows[0].payload, this.key, { requireEncryption: true }); }
    catch (error) { throw new Error(`Could not read encrypted PostgreSQL workspace data: ${error.message}`); }
    return validateStore(data);
  }

  async update(update) {
    const client = await this.pool.connect();
    try {
      await client.query('BEGIN');
      const current = await client.query(`SELECT payload FROM ${this.table} WHERE id = 1 FOR UPDATE`);
      if (!current.rows.length) throw new Error('PostgreSQL workspace state is missing.');
      const data = validateStore(decodeStore(current.rows[0].payload, this.key, { requireEncryption: true }));
      const result = update(data);
      validateStore(data);
      await client.query(
        `UPDATE ${this.table} SET payload = $1, updated_at = NOW() WHERE id = 1`,
        [encodeStore(data, this.key).toString('utf8')]
      );
      await client.query('COMMIT');
      return result;
    } catch (error) {
      try { await client.query('ROLLBACK'); } catch {}
      throw error;
    } finally {
      client.release();
    }
  }

  async seed(data) {
    validateStore(data);
    await this.ensureTable();
    const client = await this.pool.connect();
    try {
      await client.query('BEGIN');
      const inserted = await client.query(
        `INSERT INTO ${this.table} (id, payload) VALUES (1, $1) ON CONFLICT (id) DO NOTHING`,
        [encodeStore(data, this.key).toString('utf8')]
      );
      if (inserted.rowCount !== 1) throw new Error('Database already contains workspace data; refusing to overwrite it.');
      await client.query('COMMIT');
    } catch (error) {
      try { await client.query('ROLLBACK'); } catch {}
      throw error;
    } finally {
      client.release();
    }
  }

  close() { return this.pool.end(); }
}

module.exports = { PostgresStore, validateStore, databaseConfig };
