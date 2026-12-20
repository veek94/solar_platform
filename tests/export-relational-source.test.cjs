'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { randomBytes } = require('node:crypto');
const test = require('node:test');
const { exportRelationalSourceSnapshot } = require('../scripts/export-relational-source');
const { decodeStore, encodeStore } = require('../store-crypto');

function tempDirectory() { return fs.mkdtempSync(path.join(os.tmpdir(), 'sunwise-relational-source-')); }

test('source export writes a verified encrypted snapshot to a new destination and closes the store', async () => {
  const directory = tempDirectory();
  const outputPath = path.join(directory, 'source-backup.json');
  const key = randomBytes(32);
  const source = { installers: [{ id: 'installer-fixture' }], sessions: [] };
  const payload = encodeStore(source, key).toString('utf8');
  let closed = false;
  let receivedOptions;
  try {
    const result = await exportRelationalSourceSnapshot(outputPath, {
      env: {
        NODE_ENV: 'test', DATABASE_URL: 'postgres://db.example/sunwise',
        DATA_ENCRYPTION_KEY: key.toString('base64'), DATABASE_SCHEMA: 'sunwise_test', DATABASE_SSL_MODE: 'require'
      },
      createStore: options => {
        receivedOptions = options;
        return { readEncryptedSnapshot: async () => payload, close: async () => { closed = true; } };
      }
    });
    assert.equal(result.outputPath, outputPath);
    assert.equal(result.bytes, Buffer.byteLength(payload));
    assert.match(result.sha256, /^[a-f0-9]{64}$/);
    assert.deepEqual(decodeStore(fs.readFileSync(outputPath, 'utf8'), key, { requireEncryption: true }), source);
    assert.equal(receivedOptions.production, false);
    assert.equal(receivedOptions.schema, 'sunwise_test');
    assert.equal(receivedOptions.tlsMode, 'require');
    assert.equal(closed, true);
  } finally {
    fs.rmSync(directory, { recursive: true, force: true });
  }
});

test('source export refuses to overwrite a destination and still closes the store', async () => {
  const directory = tempDirectory();
  const outputPath = path.join(directory, 'existing.json');
  fs.writeFileSync(outputPath, 'keep this file');
  const key = randomBytes(32);
  let closed = false;
  try {
    await assert.rejects(exportRelationalSourceSnapshot(outputPath, {
      env: { NODE_ENV: 'test', DATABASE_URL: 'postgres://db.example/sunwise', DATA_ENCRYPTION_KEY: key.toString('base64') },
      createStore: () => ({ readEncryptedSnapshot: async () => encodeStore({ installers: [], sessions: [] }, key).toString('utf8'), close: async () => { closed = true; } })
    }), /EEXIST/);
    assert.equal(fs.readFileSync(outputPath, 'utf8'), 'keep this file');
    assert.equal(closed, true);
  } finally {
    fs.rmSync(directory, { recursive: true, force: true });
  }
});

test('source export requires database access and a valid encryption key before opening a store', async () => {
  let opened = false;
  const createStore = () => { opened = true; throw new Error('store should not be opened'); };
  await assert.rejects(exportRelationalSourceSnapshot('backup.json', { env: {}, createStore }), /DATABASE_URL is required/);
  await assert.rejects(exportRelationalSourceSnapshot('backup.json', {
    env: { DATABASE_URL: 'postgres://db.example/sunwise', DATA_ENCRYPTION_KEY: 'invalid' }, createStore
  }), /DATA_ENCRYPTION_KEY must be base64 encoding of exactly 32 random bytes/);
  assert.equal(opened, false);
});
