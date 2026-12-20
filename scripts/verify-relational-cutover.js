'use strict';

const crypto = require('node:crypto');
const fs = require('node:fs/promises');
const path = require('node:path');
const { Pool } = require('pg');
const { databaseConfig } = require('../postgres-store');
const { loadFieldKeys } = require('../server/security');
const { verifyLegacyBackfill } = require('../server/db/legacy-backfill');
const { analyzeLegacyBackfill } = require('../server/db/legacy-backfill-preflight');
const { referencesForInstaller, readLegacyMediaFiles } = require('../server/db/legacy-media');
const { readSource } = require('./preflight-relational-backfill');
const { verifyLegacyReferrals } = require('../server/db/legacy-referrals');

function schemaIdentifier(schema) {
  if (typeof schema !== 'string' || !/^[A-Za-z_][A-Za-z0-9_]{0,62}$/.test(schema)) {
    throw new Error('DATABASE_SCHEMA must be a valid PostgreSQL schema name.');
  }
  return `"${schema}"`;
}

async function expectedMigrations(migrationsDir) {
  const names = (await fs.readdir(migrationsDir))
    .filter(name => /^\d{3}_[a-z0-9_]+\.sql$/.test(name))
    .sort();
  return Promise.all(names.map(async name => ({
    version: Number(name.slice(0, 3)),
    name,
    checksum: crypto.createHash('sha256').update(await fs.readFile(path.join(migrationsDir, name))).digest('hex')
  })));
}

function migrationDifferences(expected, applied) {
  const byVersion = new Map(applied.map(row => [Number(row.version), row]));
  const expectedVersions = new Set(expected.map(row => row.version));
  const missing = expected.filter(row => !byVersion.has(row.version)).map(row => row.version);
  const changed = expected.filter(row => {
    const previous = byVersion.get(row.version);
    return previous && (previous.name !== row.name || previous.checksum !== row.checksum);
  }).map(row => row.version);
  const unexpected = applied.map(row => Number(row.version)).filter(version => !expectedVersions.has(version));
  return { missing, changed, unexpected };
}

async function verifyMigrationState({ pool, schema, migrationsDir = path.join(__dirname, '..', 'server', 'db', 'migrations') }) {
  const expected = await expectedMigrations(migrationsDir);
  const client = await pool.connect();
  try {
    await client.query('BEGIN READ ONLY');
    const result = await client.query(
      `SELECT version, name, checksum FROM ${schemaIdentifier(schema)}."sunwise_schema_migrations" ORDER BY version`
    );
    const differences = migrationDifferences(expected, result.rows);
    if (differences.missing.length || differences.changed.length || differences.unexpected.length) {
      const describe = values => values.length ? values.join(', ') : 'none';
      throw new Error(`Database migrations do not match this release (missing: ${describe(differences.missing)}; changed: ${describe(differences.changed)}; unexpected: ${describe(differences.unexpected)}).`);
    }
    await client.query('COMMIT');
    return expected.map(row => row.version);
  } catch (error) {
    try { await client.query('ROLLBACK'); } catch {}
    throw error;
  } finally {
    client.release();
  }
}

async function readPostgresLegacyMedia(pool, schema, installer) {
  const references = referencesForInstaller(installer);
  if (!references.length) return [];
  const photoIds = [...new Set(references.map(item => item.photoId))];
  const projectIds = [...new Set(references.map(item => item.projectId))];
  const client = await pool.connect();
  try {
    await client.query('BEGIN READ ONLY');
    const result = await client.query(
      `SELECT photo_map.legacy_id AS "photoId", project_map.legacy_id AS "projectId", media.payload
       FROM ${schemaIdentifier(schema)}."legacy_entity_ids" photo_map
       JOIN ${schemaIdentifier(schema)}."project_photos" photo ON photo.id = photo_map.canonical_id
       JOIN ${schemaIdentifier(schema)}."projects" project ON project.id = photo.project_id AND project.installer_id = photo_map.installer_id
       JOIN ${schemaIdentifier(schema)}."legacy_entity_ids" project_map
         ON project_map.installer_id = project.installer_id AND project_map.entity = 'project' AND project_map.canonical_id = project.id
       JOIN ${schemaIdentifier(schema)}."sunwise_project_media" media
         ON media.installer_id = project.installer_id AND media.id = photo.id AND media.project_id = photo.project_id::text
       WHERE photo_map.installer_id = $1 AND photo_map.entity = 'project_photo'
         AND photo_map.legacy_id = ANY($2::text[]) AND project_map.legacy_id = ANY($3::text[])`,
      [installer.id, photoIds, projectIds]
    );
    await client.query('COMMIT');
    return result.rows;
  } catch (error) {
    try { await client.query('ROLLBACK'); } catch {}
    throw error;
  } finally {
    client.release();
  }
}

async function main(argv = process.argv.slice(2), env = process.env) {
  if (argv.length !== 1) throw new Error('Usage: npm run verify:relational -- <verified-store-backup.json>');
  if (!env.DATABASE_URL) throw new Error('DATABASE_URL is required for relational cutover verification.');
  if (!env.DATA_ENCRYPTION_KEY) throw new Error('DATA_ENCRYPTION_KEY is required to authenticate the source backup.');
  const schema = env.DATABASE_SCHEMA || 'public';
  const store = readSource(argv[0], env.DATA_ENCRYPTION_KEY);
  if (!store.installers.length) throw new Error('The source backup contains no installer accounts.');
  const fieldKeys = loadFieldKeys(env.FIELD_KEYS || '');
  const activeKid = Number(env.FIELD_KEY_ACTIVE);
  if (!Number.isInteger(activeKid) || !fieldKeys[activeKid]) throw new Error('FIELD_KEY_ACTIVE must identify a configured FIELD_KEYS key.');
  const pool = new Pool(databaseConfig(env.DATABASE_URL, {
    production: env.NODE_ENV !== 'development' && env.NODE_ENV !== 'test',
    schema,
    caFile: env.DATABASE_CA_FILE || '',
    tlsMode: env.DATABASE_SSL_MODE || 'verify-full'
  }));
  try {
    const migrations = await verifyMigrationState({ pool, schema });
    const mediaByInstaller = new Map();
    for (const installer of store.installers) {
      const media = env.STORAGE_BACKEND === 'postgres'
        ? await readPostgresLegacyMedia(pool, schema, installer)
        : readLegacyMediaFiles(installer, { dataDir: env.DATA_DIR, dataEncryptionKey: env.DATA_ENCRYPTION_KEY });
      mediaByInstaller.set(installer.id, media);
    }
    const verifiedAt = Date.now();
    const reports = [];
    for (const installer of store.installers) {
      const sessions = store.sessions.filter(session => String(session?.installerId || '').toLowerCase() === installer.id.toLowerCase());
      const mediaRecords = mediaByInstaller.get(installer.id) || [];
      const preflight = analyzeLegacyBackfill({ installers: [installer], sessions }, {
        availableMediaIds: new Set(mediaRecords.map(item => item.photoId)),
        dataEncryptionKey: env.DATA_ENCRYPTION_KEY,
        now: verifiedAt
      });
      if (!preflight.readyForMapping) {
        const codes = [...new Set(preflight.blockers.map(item => item.code))].join(', ');
        reports.push({ verified: false, error: `Source backup preflight failed (${codes}).` });
        continue;
      }
      try {
        reports.push(await verifyLegacyBackfill({
          pool, installer, sessions, fieldKeys, activeKid, schema, mediaRecords,
          dataEncryptionKey: env.DATA_ENCRYPTION_KEY,
          requireSourceMediaCopies: env.STORAGE_BACKEND === 'postgres',
          now: verifiedAt
        }));
      } catch (error) {
        reports.push({ verified: false, error: error.message });
      }
    }
    let referrals;
    try {
      referrals = await verifyLegacyReferrals({ pool, installers: store.installers, referrals: store.referrals || [], schema });
    } catch (error) {
      referrals = { verified: false, error: error.message };
    }
    const verified = reports.every(report => report.verified === true) && referrals.verified === true;
    process.stdout.write(`${JSON.stringify({ readOnly: true, verified, migrationVersions: migrations, installers: reports, referrals }, null, 2)}\n`);
    if (!verified) process.exitCode = 1;
    return { verified, reports, referrals };
  } finally {
    await pool.end();
  }
}

if (require.main === module) {
  main().catch(error => {
    process.stderr.write(`${error.message}\n`);
    process.exitCode = 1;
  });
}

module.exports = { expectedMigrations, migrationDifferences, verifyMigrationState, readPostgresLegacyMedia, main };
