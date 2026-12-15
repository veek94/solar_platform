'use strict';

const fs = require('node:fs');
const path = require('node:path');
const { decodeStore, loadEncryptionKey } = require('../store-crypto');
const { validateStore } = require('../postgres-store');
const { analyzeLegacyBackfill } = require('../server/db/legacy-backfill-preflight');
const { readLegacyMediaFiles } = require('../server/db/legacy-media');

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

function main(argv = process.argv.slice(2), env = process.env) {
  if (argv.length !== 1) throw new Error('Usage: npm run preflight:relational -- <store.json>');
  const store = readSource(argv[0], env.DATA_ENCRYPTION_KEY);
  const media = store.installers.flatMap(installer => readLegacyMediaFiles(installer, {
    dataDir: env.DATA_DIR,
    dataEncryptionKey: env.DATA_ENCRYPTION_KEY
  }));
  const mediaOptions = { availableMediaIds: new Set(media.map(item => item.photoId)), dataEncryptionKey: env.DATA_ENCRYPTION_KEY || '' };
  const report = analyzeLegacyBackfill(store, mediaOptions);
  process.stdout.write(`${JSON.stringify(report, null, 2)}\n`);
  if (!report.readyForMapping) process.exitCode = 2;
  return report;
}

if (require.main === module) {
  try { main(); }
  catch (error) {
    process.stderr.write(`${error.message}\n`);
    process.exitCode = 1;
  }
}

module.exports = { main, readSource };
