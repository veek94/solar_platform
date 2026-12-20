'use strict';

const fs = require('node:fs');
const path = require('node:path');
const { decodeStore, loadEncryptionKey } = require('../store-crypto');
const { validateStore, databaseConfig } = require('../postgres-store');
const { Pool } = require('pg');
const { analyzeLegacyBackfill } = require('../server/db/legacy-backfill-preflight');
const { readLegacyMediaFiles, referencesForInstaller, validatePhotoPayload } = require('../server/db/legacy-media');
const { analyzeLegacyReferrals } = require('../server/db/legacy-referrals');

function readSource(filename, encodedKey) {
  const source = path.resolve(filename);
  const serialized = fs.readFileSync(source, 'utf8');
  const record = JSON.parse(serialized);
  const store = record?.format === 'sunwise-aes-256-gcm-v1'
    ? decodeStore(serialized, loadEncryptionKey(encodedKey || ''), { requireEncryption: true })
    : record;
  validateStore(store);
  return store;
}

function schemaIdentifier(schema) {
  if (typeof schema !== 'string' || !/^[A-Za-z_][A-Za-z0-9_]{0,62}$/.test(schema)) throw new Error('DATABASE_SCHEMA must be a valid PostgreSQL schema name.');
  return `"${schema}"`;
}

async function readPostgresSourceMedia(pool, schema, installer, dataEncryptionKey) {
  const references = referencesForInstaller(installer);
  if (!references.length) return [];
  const byId = new Map(references.map(reference => [reference.photoId, reference]));
  const client = await pool.connect();
  try {
    await client.query('BEGIN READ ONLY');
    const result = await client.query(
      `SELECT id::text AS "photoId", project_id AS "projectId", payload
       FROM ${schemaIdentifier(schema)}."sunwise_project_media"
       WHERE installer_id = $1`,
      [installer.id]
    );
    const mediaById = new Map();
    for (const row of result.rows) {
      const reference = byId.get(row.photoId);
      if (!reference || reference.projectId !== row.projectId || mediaById.has(row.photoId)) {
        throw new Error('PostgreSQL project media does not match the source snapshot; reconcile before backfill.');
      }
      validatePhotoPayload(row.payload, loadEncryptionKey(dataEncryptionKey || ''));
      mediaById.set(row.photoId, row);
    }
    const missing = [...byId.keys()].filter(photoId => !mediaById.has(photoId));
    if (missing.length) throw new Error('A referenced PostgreSQL project photo is missing; reconcile before backfill.');
    await client.query('COMMIT');
    return [...mediaById.values()];
  } catch (error) {
    try { await client.query('ROLLBACK'); } catch {}
    throw error;
  } finally {
    client.release();
  }
}

async function main(argv = process.argv.slice(2), env = process.env) {
  if (argv.length !== 1) throw new Error('Usage: npm run preflight:relational -- <store.json>');
  const store = readSource(argv[0], env.DATA_ENCRYPTION_KEY);
  let pool;
  let media;
  try {
    if (env.STORAGE_BACKEND === 'postgres') {
      if (!env.DATABASE_URL) throw new Error('DATABASE_URL is required to verify PostgreSQL project media.');
      const schema = env.DATABASE_SCHEMA || 'public';
      pool = new Pool(databaseConfig(env.DATABASE_URL, {
        production: env.NODE_ENV !== 'development' && env.NODE_ENV !== 'test',
        schema,
        caFile: env.DATABASE_CA_FILE || '',
        tlsMode: env.DATABASE_SSL_MODE || 'verify-full'
      }));
      media = [];
      for (const installer of store.installers) {
        media.push(...await readPostgresSourceMedia(pool, schema, installer, env.DATA_ENCRYPTION_KEY || ''));
      }
    } else {
      media = store.installers.flatMap(installer => readLegacyMediaFiles(installer, {
        dataDir: env.DATA_DIR,
        dataEncryptionKey: env.DATA_ENCRYPTION_KEY
      }));
    }
  } finally {
    if (pool) await pool.end();
  }
  const mediaOptions = { availableMediaIds: new Set(media.map(item => item.photoId)), dataEncryptionKey: env.DATA_ENCRYPTION_KEY || '' };
  const report = analyzeLegacyBackfill(store, mediaOptions);
  const referralReport = analyzeLegacyReferrals(store);
  const combined = { installers: report, referrals: referralReport };
  process.stdout.write(`${JSON.stringify(combined, null, 2)}\n`);
  if (!report.readyForMapping || !referralReport.readyForMapping) process.exitCode = 2;
  return combined;
}

if (require.main === module) {
  try { main().catch(error => {
    process.stderr.write(`${error.message}\n`);
    process.exitCode = 1;
  }); }
  catch (error) {
    process.stderr.write(`${error.message}\n`);
    process.exitCode = 1;
  }
}

module.exports = { main, readSource, readPostgresSourceMedia };
