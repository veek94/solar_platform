const crypto = require('node:crypto');

const format = 'sunwise-aes-256-gcm-v1';
const associatedData = Buffer.from('sunwise-json-workspace-v1', 'utf8');

function loadEncryptionKey(value = '') {
  if (!value) return null;
  const key = Buffer.from(value, 'base64');
  if (key.length !== 32 || key.toString('base64') !== value) {
    throw new Error('DATA_ENCRYPTION_KEY must be base64 encoding of exactly 32 random bytes.');
  }
  return key;
}

function encodeStore(data, key) {
  const plaintext = Buffer.from(JSON.stringify(data, null, 2), 'utf8');
  if (!key) return plaintext;

  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', key, iv);
  cipher.setAAD(associatedData);
  const ciphertext = Buffer.concat([cipher.update(plaintext), cipher.final()]);
  return Buffer.from(JSON.stringify({
    format,
    iv: iv.toString('base64'),
    tag: cipher.getAuthTag().toString('base64'),
    data: ciphertext.toString('base64')
  }, null, 2), 'utf8');
}

function decodeStore(serialized, key, { requireEncryption = false } = {}) {
  const record = JSON.parse(serialized);
  if (!record || record.format !== format) {
    if (key || requireEncryption) throw new Error('Workspace data is not encrypted with the configured key.');
    return record;
  }
  if (!key) throw new Error('DATA_ENCRYPTION_KEY is required to read encrypted workspace data.');

  const iv = Buffer.from(record.iv || '', 'base64');
  const tag = Buffer.from(record.tag || '', 'base64');
  const ciphertext = Buffer.from(record.data || '', 'base64');
  if (iv.length !== 12 || tag.length !== 16 || !ciphertext.length) throw new Error('Encrypted workspace data is malformed.');
  const decipher = crypto.createDecipheriv('aes-256-gcm', key, iv);
  decipher.setAAD(associatedData);
  decipher.setAuthTag(tag);
  const plaintext = Buffer.concat([decipher.update(ciphertext), decipher.final()]);
  return JSON.parse(plaintext.toString('utf8'));
}

module.exports = { encodeStore, decodeStore, loadEncryptionKey };
