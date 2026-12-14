'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { createHash } = require('node:crypto');
const { encodeStore, loadEncryptionKey } = require('../store-crypto');
const { readLegacyMediaFiles } = require('../server/db/legacy-media');

const installerId = '2a8db0b4-d301-41d8-a42e-cc86095c24ce';
const projectId = 'project-1';
const photoId = 'bfe9291c-740b-44a4-a5a2-e9edaf5c64f7';
const bytes = Buffer.from([0xff, 0xd8, 0xff, 0x10]);

function digest(value) { return createHash('sha256').update(value).digest('hex'); }

test('legacy media reader verifies encrypted source files without exposing photo bytes', () => {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'sunwise-legacy-media-'));
  const keyText = Buffer.alloc(32, 11).toString('base64');
  const key = loadEncryptionKey(keyText);
  const sourceFile = path.join(directory, 'project-media', digest(installerId), digest(projectId), `${photoId}.json`);
  fs.mkdirSync(path.dirname(sourceFile), { recursive: true });
  const payload = encodeStore({ contentType: 'image/jpeg', name: 'site.jpg', data: bytes.toString('base64') }, key).toString('utf8');
  fs.writeFileSync(sourceFile, payload);
  const installer = { id: installerId, workspace: { projects: [{ id: projectId, journal: [{ photos: [{ id: photoId }] }] }] } };
  try {
    const rows = readLegacyMediaFiles(installer, { dataDir: directory, dataEncryptionKey: keyText });
    assert.equal(rows.length, 1);
    assert.equal(rows[0].photoId, photoId);
    assert.equal(rows[0].projectId, projectId);
    assert.equal(rows[0].payload, payload);
    assert.doesNotMatch(JSON.stringify(rows), /\/9j|site\.jpg/);
  } finally { fs.rmSync(directory, { recursive: true, force: true }); }
});

test('legacy media reader fails closed when a referenced image is absent', () => {
  const installer = { id: installerId, workspace: { projects: [{ id: projectId, journal: [{ photos: [{ id: photoId }] }] }] } };
  assert.throws(() => readLegacyMediaFiles(installer, { dataDir: os.tmpdir(), dataEncryptionKey: Buffer.alloc(32, 11).toString('base64') }), /missing from DATA_DIR/);
});
