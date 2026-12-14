const {
  createCipheriv,
  createDecipheriv,
  createHash,
  createHmac,
  randomBytes,
  scrypt,
  timingSafeEqual
} = require('node:crypto');
const { promisify } = require('node:util');
const scryptAsync = promisify(scrypt);

const FIELD_ENVELOPE_HEADER_BYTES = 29;
const PASSWORD_KDF_CURRENT = Object.freeze({ algorithm: 'scrypt', cost: 131072, blockSize: 8, parallelization: 1, keyLength: 64 });
const PASSWORD_KDF_PREVIOUS = Object.freeze({ algorithm: 'scrypt', cost: 32768, blockSize: 8, parallelization: 1, keyLength: 64 });
const PASSWORD_KDF_LEGACY = Object.freeze({ algorithm: 'scrypt', cost: 16384, blockSize: 8, parallelization: 1, keyLength: 64 });
const MAX_CONCURRENT_PASSWORD_HASHES = 2;
let activePasswordHashes = 0;
const passwordHashWaiters = [];

async function acquirePasswordHashSlot() {
  if (activePasswordHashes < MAX_CONCURRENT_PASSWORD_HASHES) {
    activePasswordHashes++;
    return;
  }
  await new Promise(resolve => passwordHashWaiters.push(resolve));
}

function releasePasswordHashSlot() {
  const next = passwordHashWaiters.shift();
  if (next) next();
  else activePasswordHashes--;
}

function samePasswordKdf(actual, expected) {
  return actual?.algorithm === expected.algorithm
    && actual.cost === expected.cost
    && actual.blockSize === expected.blockSize
    && actual.parallelization === expected.parallelization
    && actual.keyLength === expected.keyLength;
}

function storedPasswordKdf(installer) {
  if (!installer?.passwordKdf) return PASSWORD_KDF_LEGACY;
  for (const candidate of [PASSWORD_KDF_CURRENT, PASSWORD_KDF_PREVIOUS, PASSWORD_KDF_LEGACY]) {
    if (samePasswordKdf(installer.passwordKdf, candidate)) return candidate;
  }
  return null;
}

function serializePasswordCredential(installer) {
  const kdf = storedPasswordKdf(installer);
  if (!kdf || !/^[a-f0-9]{32}$/i.test(installer?.salt || '') || !/^[a-f0-9]{128}$/i.test(installer?.passwordHash || '')) {
    throw new Error('Password credential cannot be represented safely.');
  }
  return `scrypt$${kdf.cost}$${kdf.blockSize}$${kdf.parallelization}$${installer.salt}$${installer.passwordHash}`;
}

function parseSerializedPasswordCredential(serialized) {
  const match = /^scrypt\$(\d+)\$(\d+)\$(\d+)\$([a-f0-9]{32})\$([a-f0-9]{128})$/i.exec(String(serialized || ''));
  if (!match) throw new Error('Stored password credential is invalid.');
  const credential = {
    salt: match[4],
    passwordHash: match[5],
    passwordKdf: { algorithm: 'scrypt', cost: Number(match[1]), blockSize: Number(match[2]), parallelization: Number(match[3]), keyLength: 64 }
  };
  if (!storedPasswordKdf(credential)) throw new Error('Stored password credential uses an unsupported KDF.');
  return credential;
}

async function derivePasswordHash(password, salt, kdf = PASSWORD_KDF_CURRENT) {
  await acquirePasswordHashSlot();
  try {
    return (await scryptAsync(password, salt, kdf.keyLength, {
      N: kdf.cost,
      r: kdf.blockSize,
      p: kdf.parallelization,
      maxmem: 256 * 1024 * 1024
    })).toString('hex');
  } finally {
    releasePasswordHashSlot();
  }
}

async function createPasswordCredential(password) {
  const salt = randomBytes(16).toString('hex');
  return {
    salt,
    passwordHash: await derivePasswordHash(password, salt),
    passwordKdf: { ...PASSWORD_KDF_CURRENT }
  };
}

async function verifyPasswordCredential(password, installer) {
  const kdf = storedPasswordKdf(installer);
  if (!kdf || !/^[a-f0-9]{32}$/i.test(installer?.salt || '') || !/^[a-f0-9]{128}$/i.test(installer?.passwordHash || '')) {
    await derivePasswordHash(password, 'sunwise-invalid-account-salt');
    return false;
  }
  const candidate = Buffer.from(await derivePasswordHash(password, installer.salt, kdf), 'hex');
  return timingSafeEqual(candidate, Buffer.from(installer.passwordHash, 'hex'));
}

async function verifySerializedPasswordCredential(password, serialized) {
  return verifyPasswordCredential(password, parseSerializedPasswordCredential(serialized));
}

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
  PASSWORD_KDF_CURRENT,
  createPasswordCredential,
  loadFieldKeys,
  encryptField,
  decryptField,
  needsReencrypt,
  newToken,
  hashToken,
  verifyHmacSha512,
  storedPasswordKdf,
  verifyPasswordCredential,
  serializePasswordCredential,
  parseSerializedPasswordCredential,
  verifySerializedPasswordCredential
};
