const assert = require('node:assert/strict');
const { randomBytes, randomUUID } = require('node:crypto');
const test = require('node:test');
const { Pool } = require('pg');
const { databaseConfig } = require('../postgres-store');
const { runMigrations } = require('../server/db/migrate');
const { PostgresRepository } = require('../server/db/repository');

test('relational repository accepts 50 concurrent tenant-scoped writes without loss', {
  skip: !process.env.TEST_POSTGRES_URL && 'TEST_POSTGRES_URL is not set'
}, async () => {
  const schema = `sunwise_repo_${randomBytes(6).toString('hex')}`;
  const pool = new Pool(databaseConfig(process.env.TEST_POSTGRES_URL, {
    production: false,
    schema,
    caFile: '',
    tlsMode: 'verify-full'
  }));
  try {
    await runMigrations({ pool, schema });
    const installerId = randomUUID();
    const customerId = randomUUID();
    const projectId = randomUUID();
    await pool.query(`INSERT INTO "${schema}".installers (id, email, password_hash, business_name) VALUES ($1, $2, $3, $4)`, [installerId, `${installerId}@example.test`, 'test-hash', 'Test Installer']);
    await pool.query(`INSERT INTO "${schema}".customers (id, installer_id, name) VALUES ($1, $2, $3)`, [customerId, installerId, 'Test Customer']);
    await pool.query(`INSERT INTO "${schema}".projects (id, installer_id, customer_id, title) VALUES ($1, $2, $3, $4)`, [projectId, installerId, customerId, 'Contention test']);

    const repository = new PostgresRepository({ pool, schema });
    const results = await Promise.all(Array.from({ length: 50 }, (_, index) =>
      repository.appendInstallerMessage(installerId, projectId, `Concurrent update ${index + 1}`)
    ));
    assert.equal(results.filter(Boolean).length, 50);
    const count = await pool.query(`SELECT count(*)::integer AS count FROM "${schema}".messages WHERE project_id = $1`, [projectId]);
    assert.equal(count.rows[0].count, 50);
    assert.equal(await repository.appendInstallerMessage(randomUUID(), projectId, 'Cross-tenant write'), null);
  } finally {
    await pool.query(`DROP SCHEMA IF EXISTS "${schema}" CASCADE`);
    await pool.end();
  }
});
