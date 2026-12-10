const assert = require('node:assert/strict');
const { randomBytes, createHmac } = require('node:crypto');
const test = require('node:test');
const { loadFieldKeys, encryptField, decryptField, needsReencrypt, newToken, verifyHmacSha512 } = require('../server/security');

function keySpec(id, key = randomBytes(32)) {
  return [`${id}:${key.toString('base64')}`, key];
}

test('field key config validates unique one-byte key IDs and 32-byte canonical keys', () => {
  const [entry, key] = keySpec(1);
  assert.deepEqual(loadFieldKeys(entry)[1], key);
  assert.throws(() => loadFieldKeys(`${entry},${entry}`), /duplicate key ID/);
  assert.throws(() => loadFieldKeys('0:YWJj'), /invalid or duplicate key ID/);
  assert.throws(() => loadFieldKeys('1:YWJj'), /exactly 32 bytes/);
  assert.throws(() => loadFieldKeys(''), /at least one key/);
});

test('AES-256-GCM field envelope authenticates row and column associated data', () => {
  const [oldEntry] = keySpec(1);
  const [activeEntry] = keySpec(2);
  const keys = loadFieldKeys(`${oldEntry},${activeEntry}`);
  const aad = 'customers.phone_enc:customer-1';
  const encrypted = encryptField('+2348012345678', keys, 1, aad);
  assert.equal(encrypted[0], 1);
  assert.equal(decryptField(encrypted, keys, aad), '+2348012345678');
  assert.throws(() => decryptField(encrypted, keys, `${aad}:other`));
  assert.equal(needsReencrypt(encrypted, 2), true);
  const rotated = encryptField(decryptField(encrypted, keys, aad), keys, 2, aad);
  assert.equal(needsReencrypt(rotated, 2), false);
  assert.equal(decryptField(rotated, keys, aad), '+2348012345678');
});

test('field encryption rejects absent keys, malformed envelopes, and null values', () => {
  const keys = loadFieldKeys(keySpec(1)[0]);
  assert.throws(() => encryptField(null, keys, 1), /non-null/);
  assert.throws(() => encryptField('value', keys, 2), /configured field-encryption key/);
  assert.throws(() => decryptField(Buffer.from('short'), keys), /malformed/);
  assert.throws(() => decryptField(encryptField('v', keys, 1), Object.create(null)), /not configured/);
});

test('portal tokens contain 256 bits of randomness and expose only a SHA-256 lookup hash', () => {
  const { token, tokenHash } = newToken();
  assert.equal(Buffer.from(token, 'base64url').length, 32);
  assert.equal(tokenHash.length, 32);
  assert.notEqual(tokenHash.toString(), token);
});

test('webhook HMAC verifies the raw body and rejects malformed signatures', () => {
  const rawBody = Buffer.from('{"event":"transfer.success"}');
  const secret = 'test-webhook-secret';
  const signature = createHmac('sha512', secret).update(rawBody).digest('hex');
  assert.equal(verifyHmacSha512(rawBody, signature, secret), true);
  assert.equal(verifyHmacSha512(rawBody, signature, 'wrong'), false);
  assert.equal(verifyHmacSha512(rawBody, 'abcd', secret), false);
  assert.equal(verifyHmacSha512(Buffer.from('changed'), signature, secret), false);
});
