'use strict';

const { Pool } = require('pg');
const { databaseConfig } = require('../postgres-store');
const { loadFieldKeys } = require('../server/security');
const { runMigrations } = require('../server/db/migrate');
const { backfillLegacyInstaller } = require('../server/db/legacy-backfill');
const { analyzeLegacyBackfill } = require('../server/db/legacy-backfill-preflight');
const { readSource } = require('./preflight-relational-backfill');
const { readLegacyMediaFiles } = require('../server/db/legacy-media');
const { analyzeLegacyReferrals, backfillLegacyReferrals } = require('../server/db/legacy-referrals');

async function main(argv = process.argv.slice(2), env = process.env) {
  if (argv.length !== 1) throw new Error('Usage: npm run backfill:relational -- <store.json>');
  if (!env.DATABASE_URL) throw new Error('DATABASE_URL is required for relational backfill.');
  const schema = env.DATABASE_SCHEMA || 'public';
  if (!/^[A-Za-z_][A-Za-z0-9_]{0,62}$/.test(schema)) throw new Error('DATABASE_SCHEMA must be a valid PostgreSQL schema name.');

  const store = readSource(argv[0], env.DATA_ENCRYPTION_KEY);
  const mediaByInstaller = new Map(store.installers.map(installer => [installer.id, env.STORAGE_BACKEND === 'postgres'
    ? []
    : readLegacyMediaFiles(installer, { dataDir: env.DATA_DIR, dataEncryptionKey: env.DATA_ENCRYPTION_KEY })]));
  const sourceMedia = [...mediaByInstaller.values()].flat();
  const mediaOptions = env.STORAGE_BACKEND === 'postgres'
    ? { mediaInPostgres: true, trustMediaInPostgres: true, dataEncryptionKey: env.DATA_ENCRYPTION_KEY || '' }
    : { availableMediaIds: new Set(sourceMedia.map(item => item.photoId)), dataEncryptionKey: env.DATA_ENCRYPTION_KEY || '' };
  const preflight = analyzeLegacyBackfill(store, mediaOptions);
  const referralPreflight = analyzeLegacyReferrals(store);
  process.stdout.write(`${JSON.stringify({ installers: preflight, referrals: referralPreflight }, null, 2)}\n`);
  if (!preflight.readyForMapping || !referralPreflight.readyForMapping) {
    throw new Error('Backfill stopped: resolve all installer and referral preflight findings before writing to PostgreSQL.');
  }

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
    await runMigrations({ pool, schema });
    const results = [];
    for (const installer of store.installers) {
      results.push(await backfillLegacyInstaller({
        pool,
        installer,
        sessions: store.sessions.filter(session => String(session?.installerId || '').toLowerCase() === installer.id.toLowerCase()),
        fieldKeys,
        activeKid,
        schema,
        mediaRecords: mediaByInstaller.get(installer.id) || [],
        mediaInPostgres: env.STORAGE_BACKEND === 'postgres',
        dataEncryptionKey: env.DATA_ENCRYPTION_KEY || ''
      }));
    }
    const referralResult = await backfillLegacyReferrals({ pool, installers: store.installers, referrals: store.referrals || [], schema });
    process.stdout.write(`${JSON.stringify({ completed: true, installers: results, referrals: referralResult }, null, 2)}\n`);
    return { installers: results, referrals: referralResult };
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

module.exports = { main };
