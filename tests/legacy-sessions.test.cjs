'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { buildLegacySessionRows } = require('../server/db/legacy-sessions');

const installerId = '2a8db0b4-d301-41d8-a42e-cc86095c24ce';

test('session mapper preserves only matching installer sessions as SHA-256 bytes', () => {
  const sessionHash = 'a'.repeat(64);
  const rows = buildLegacySessionRows(installerId, [
    { hash: sessionHash, installerId, expires: 1_900_000_000_000 },
    { hash: 'b'.repeat(64), installerId: '2e8db0b4-d301-41d8-a42e-cc86095c24ce', expires: 1_900_000_000_000 }
  ]);

  assert.equal(rows.length, 1);
  assert.deepEqual(rows[0].id_hash, Buffer.from(sessionHash, 'hex'));
  assert.equal(rows[0].installer_id, installerId);
  assert.equal(rows[0].expires_at, new Date(1_900_000_000_000).toISOString());
});

test('session mapper refuses malformed token hashes and invalid expiries', () => {
  assert.throws(() => buildLegacySessionRows(installerId, [{ hash: 'not-a-hash', installerId, expires: 1_900_000_000_000 }]), /cannot be preserved safely/);
  assert.throws(() => buildLegacySessionRows(installerId, [{ hash: 'a'.repeat(64), installerId, expires: '1900000000000' }]), /cannot be preserved safely/);
});

test('session mapper omits expired sessions at the supplied cutoff', () => {
  const rows = buildLegacySessionRows(installerId, [
    { hash: 'a'.repeat(64), installerId, expires: 1_899_999_999_999 },
    { hash: 'b'.repeat(64), installerId, expires: 1_900_000_000_001 }
  ], { now: 1_900_000_000_000 });
  assert.deepEqual(rows.map(row => row.id_hash), [Buffer.from('b'.repeat(64), 'hex')]);
});
