'use strict';

const fs = require('node:fs');
const path = require('node:path');
const { createHash } = require('node:crypto');
const { decodeStore, loadEncryptionKey } = require('../../store-crypto');

const SHA256 = value => createHash('sha256').update(value).digest('hex');

function referencesForInstaller(installer) {
  const references = [];
  for (const project of installer?.workspace?.projects || []) {
    for (const entry of project?.journal || []) {
      for (const photo of entry?.photos || []) references.push({ installerId: installer.id, projectId: project.id, photoId: photo.id });
    }
  }
  return references;
}

function validatePhotoPayload(payload, encryptionKey) {
  let record;
  try { record = decodeStore(payload, encryptionKey, { requireEncryption: true }); }
  catch { throw new Error('Legacy journal media could not be decrypted with DATA_ENCRYPTION_KEY.'); }
  const type = String(record?.contentType || '').toLowerCase();
  const encoded = String(record?.data || '');
  if (!['image/jpeg', 'image/png', 'image/webp'].includes(type) || !/^[A-Za-z0-9+/]*={0,2}$/.test(encoded)) {
    throw new Error('Legacy journal media metadata is invalid.');
  }
  const bytes = Buffer.from(encoded, 'base64');
  if (!bytes.length || bytes.length > 2 * 1024 * 1024 || bytes.toString('base64').replace(/=+$/, '') !== encoded.replace(/=+$/, '')) {
    throw new Error('Legacy journal media data is invalid.');
  }
  const signatureValid = type === 'image/jpeg' ? bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff
    : type === 'image/png' ? bytes.subarray(0, 8).equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]))
      : bytes.subarray(0, 4).toString('ascii') === 'RIFF' && bytes.subarray(8, 12).toString('ascii') === 'WEBP';
  if (!signatureValid) throw new Error('Legacy journal media content does not match its image type.');
  return record;
}

function readLegacyMediaFiles(installer, { dataDir, dataEncryptionKey } = {}) {
  const references = referencesForInstaller(installer);
  if (!references.length) return [];
  if (typeof dataDir !== 'string' || !dataDir.trim()) return [];
  const key = loadEncryptionKey(dataEncryptionKey || '');
  return references.map(reference => {
    if (!/^[0-9a-f-]{36}$/i.test(String(reference.photoId || ''))) throw new Error('Legacy project photo ID is invalid.');
    const sourcePath = path.join(
      path.resolve(dataDir),
      'project-media',
      SHA256(reference.installerId),
      SHA256(reference.projectId),
      `${reference.photoId}.json`
    );
    let payload;
    try { payload = fs.readFileSync(sourcePath, 'utf8'); }
    catch (error) {
      if (error.code === 'ENOENT') throw new Error('A project journal photo is missing from DATA_DIR/project-media; no media was changed.');
      throw error;
    }
    validatePhotoPayload(payload, key);
    return { ...reference, payload };
  });
}

module.exports = { readLegacyMediaFiles, referencesForInstaller, validatePhotoPayload };
