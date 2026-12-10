const {
  createCipheriv,
  createDecipheriv,
  createHash,
  createHmac,
  randomBytes,
  timingSafeEqual
} = require('node:crypto');

const FIELD_ENVELOPE_HEADER_BYTES = 29;

function decodeKey(value, label) {
  const key = Buffer.from(value, 'base64');
  if (key.length !== 32 || key.toString('base64') !== value) throw new Error(`${label} must be base64 encoding of exactly 32 bytes.`);
  return key;
}

function loadFieldKeys(spec = '') {
  if (typeof spec !== 'string' || !spec.trim()) throw new Error('FIELD_KEYS must contain at least one key.');
  const keys = Object.create(null);
  for (const entry of spec.split(',')) {
    const match = /^(\d{1,3}):([A-Za-z0-9+/]+={0,2})$/.exec(entry.trim());
    if (!match) throw new Error('FIELD_KEYS must use comma-separated kid:base64-key entries.');
    const kid = Number(match[1]);
    if (kid < 1 || kid > 255 || Object.hasOwn(keys, kid)) throw new Error('FIELD_KEYS contains an invalid or duplicate key ID.');
    keys[kid] = decodeKey(match[2], `FIELD_KEYS key ${kid}`);
  }
  return keys;
}

function validateActiveKid(keys, activeKid) {
  const id = Number(activeKid);
  if (!Number.isInteger(id) || id < 1 || id > 255 || !keys?.[id]) throw new Error('FIELD_KEY_ACTIVE must identify a configured field-encryption key.');
  return id;
}

function encryptField(plain, keys, activeKid, aad = '') {
  if (plain === null || plain === undefined) throw new Error('Field encryption requires a non-null value.');
  const kid = validateActiveKid(keys, activeKid);
  const iv = randomBytes(12);
  const cipher = createCipheriv('aes-256-gcm', keys[kid], iv);
  cipher.setAAD(Buffer.from(String(aad), 'utf8'));
  const ciphertext = Buffer.concat([cipher.update(String(plain), 'utf8'), cipher.final()]);
  return Buffer.concat([Buffer.from([kid]), iv, cipher.getAuthTag(), ciphertext]);
}

function decryptField(envelope, keys, aad = '') {
  if (!Buffer.isBuffer(envelope) || envelope.length < FIELD_ENVELOPE_HEADER_BYTES) throw new Error('Encrypted field is malformed.');
  const kid = envelope[0];
  const key = keys?.[kid];
  if (!key) throw new Error(`Field-encryption key ${kid} is not configured.`);
  const iv = envelope.subarray(1, 13);
  const tag = envelope.subarray(13, 29);
  const ciphertext = envelope.subarray(29);
  const decipher = createDecipheriv('aes-256-gcm', key, iv);
  decipher.setAAD(Buffer.from(String(aad), 'utf8'));
  decipher.setAuthTag(tag);
  return Buffer.concat([decipher.update(ciphertext), decipher.final()]).toString('utf8');
}

function needsReencrypt(envelope, activeKid) {
  if (!Buffer.isBuffer(envelope) || envelope.length < FIELD_ENVELOPE_HEADER_BYTES) throw new Error('Encrypted field is malformed.');
  if (!Number.isInteger(Number(activeKid)) || Number(activeKid) < 1 || Number(activeKid) > 255) throw new Error('FIELD_KEY_ACTIVE is invalid.');
  return envelope[0] !== Number(activeKid);
}

function newToken() {
  const token = randomBytes(32).toString('base64url');
  return { token, tokenHash: hashToken(token) };
}

function hashToken(token) {
  if (typeof token !== 'string' || !token) throw new Error('A token is required.');
  return createHash('sha256').update(token).digest();
}

function verifyHmacSha512(rawBody, signatureHex, secret) {
  if (!Buffer.isBuffer(rawBody) || typeof secret !== 'string' || !secret || typeof signatureHex !== 'string' || !/^[0-9a-f]{128}$/i.test(signatureHex)) return false;
  const expected = createHmac('sha512', secret).update(rawBody).digest();
  const supplied = Buffer.from(signatureHex, 'hex');
  return supplied.length === expected.length && timingSafeEqual(supplied, expected);
}

module.exports = {
  FIELD_ENVELOPE_HEADER_BYTES,
  loadFieldKeys,
  encryptField,
  decryptField,
  needsReencrypt,
  newToken,
  hashToken,
  verifyHmacSha512
};
