const assert = require('node:assert/strict');
const { spawnSync } = require('node:child_process');
const crypto = require('node:crypto');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const test = require('node:test');
const { decodeStore, encodeStore } = require('../store-crypto');

const restoreScript = path.join(__dirname, '..', 'restore-store.js');

function withRestoreFixture(run) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'sunwise-restore-test-'));
  const key = crypto.randomBytes(32);
  const store = { installers: [{ id: 'installer-1' }], sessions: [{ id: 'session-1' }] };
  const backup = path.join(root, 'backup.json');
  const serialized = encodeStore(store, key).toString('utf8');
  fs.writeFileSync(backup, serialized, { mode: 0o600 });
  try { return run({ root, key, store, backup, serialized }); }
  finally { fs.rmSync(root, { recursive: true, force: true }); }
}

function runRestore(backup, destination, key) {
  return spawnSync(process.execPath, [restoreScript, backup, destination], {
    encoding: 'utf8',
    env: { ...process.env, DATA_ENCRYPTION_KEY: key.toString('base64') }
  });
}

test('restore-store verifies and restores an encrypted backup without changing its source', () => {
  withRestoreFixture(({ root, key, store, backup, serialized }) => {
    const destination = path.join(root, 'restored-data');
    const result = runRestore(backup, destination, key);
    assert.equal(result.status, 0, result.stderr);
    assert.match(result.stdout, /Verified encrypted backup restored/);
    const restored = fs.readFileSync(path.join(destination, 'store.json'), 'utf8');
    assert.deepEqual(decodeStore(restored, key, { requireEncryption: true }), store);
    assert.equal(fs.readFileSync(backup, 'utf8'), serialized);
  });
});

test('restore-store refuses a non-empty destination and preserves existing data', () => {
  withRestoreFixture(({ root, key, backup }) => {
    const destination = path.join(root, 'non-empty-data');
    fs.mkdirSync(destination);
    const sentinel = path.join(destination, 'keep.txt');
    fs.writeFileSync(sentinel, 'keep this file');
    const result = runRestore(backup, destination, key);
    assert.notEqual(result.status, 0);
    assert.match(result.stderr, /destination must be empty/i);
    assert.equal(fs.readFileSync(sentinel, 'utf8'), 'keep this file');
    assert.equal(fs.existsSync(path.join(destination, 'store.json')), false);
  });
});

test('restore-store refuses a symlink destination instead of writing through it', t => {
  withRestoreFixture(({ root, key, backup }) => {
    const realDirectory = path.join(root, 'real-empty-data');
    const symlinkDirectory = path.join(root, 'linked-data');
    fs.mkdirSync(realDirectory);
    try { fs.symlinkSync(realDirectory, symlinkDirectory, process.platform === 'win32' ? 'junction' : 'dir'); }
    catch (error) {
      if (['EPERM', 'EACCES', 'ENOTSUP'].includes(error.code)) return t.skip(`symlink creation is unavailable: ${error.code}`);
      throw error;
    }

    const result = runRestore(backup, symlinkDirectory, key);
    assert.notEqual(result.status, 0);
    assert.match(result.stderr, /cannot be a symbolic link or junction/i);
    assert.deepEqual(fs.readdirSync(realDirectory), []);
  });
});

test('restore-store refuses a non-directory destination without changing it', () => {
  withRestoreFixture(({ root, key, backup }) => {
    const destination = path.join(root, 'not-a-directory');
    fs.writeFileSync(destination, 'preserve this file');
    const result = runRestore(backup, destination, key);
    assert.notEqual(result.status, 0);
    assert.match(result.stderr, /destination must be a directory/i);
    assert.equal(fs.readFileSync(destination, 'utf8'), 'preserve this file');
  });
});

test('restore-store rejects a wrong key before creating the destination', () => {
  withRestoreFixture(({ root, backup }) => {
    const destination = path.join(root, 'wrong-key-data');
    const wrongKey = crypto.randomBytes(32);
    const result = runRestore(backup, destination, wrongKey);
    assert.notEqual(result.status, 0);
    assert.equal(fs.existsSync(destination), false);
  });
});

test('restore-store rejects plaintext and malformed stores before creating the destination', () => {
  withRestoreFixture(({ root, key }) => {
    const destination = path.join(root, 'invalid-data');
    const plaintextBackup = path.join(root, 'plaintext.json');
    fs.writeFileSync(plaintextBackup, JSON.stringify({ installers: [], sessions: [] }));
    const result = runRestore(plaintextBackup, destination, key);
    assert.notEqual(result.status, 0);
    assert.match(result.stderr, /not encrypted/);
    assert.equal(fs.existsSync(destination), false);
  });
});
