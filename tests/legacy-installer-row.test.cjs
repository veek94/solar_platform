'use strict';

const assert = require('node:assert/strict');
const test = require('node:test');
const { buildLegacyInstallerRow } = require('../server/db/legacy-installer-row');
const { PASSWORD_KDF_CURRENT, decryptField } = require('../server/security');

const installerId = '2a8db0b4-d301-41d8-a42e-cc86095c24ce';
const keys = { 1: Buffer.alloc(32, 9) };

function fixture() {
  return {
    id: installerId,
    name: 'Demo Installer',
    email: 'INSTALLER@example.test',
    salt: 'a'.repeat(32),
    passwordHash: 'b'.repeat(128),
    passwordKdf: { ...PASSWORD_KDF_CURRENT },
    createdAt: '2026-11-30T10:00:00.000Z',
    businessProfile: {
      businessName: 'Demo Solar Ltd',
      phone: '+234 803 123 4567',
      address: '12 Example Road',
      serviceArea: 'Lagos'
    },
    contactVerification: {
      email: { address: 'INSTALLER@example.test', verifiedAt: '2026-12-01T10:30:00.000Z' },
      phone: { number: '+234 803 123 4567', verifiedAt: '2026-12-02T11:30:00.000Z' }
    }
  };
}

test('installer row conversion preserves verified profile and serializes the supported password KDF', () => {
  const row = buildLegacyInstallerRow(fixture(), { fieldKeys: keys, activeKid: 1 });
  assert.equal(row.email, 'installer@example.test');
  assert.equal(row.password_hash, `scrypt$${PASSWORD_KDF_CURRENT.cost}$8$1$${'a'.repeat(32)}$${'b'.repeat(128)}`);
  assert.equal(row.installer_name, 'Demo Installer');
  assert.equal(row.business_name, 'Demo Solar Ltd');
  assert.equal(row.whatsapp_e164, '2348031234567');
  assert.equal(row.email_verified_at, '2026-12-01T10:30:00.000Z');
  assert.equal(row.phone_verified_at, '2026-12-02T11:30:00.000Z');
  assert.equal(row.created_at, '2026-11-30T10:00:00.000Z');
  assert.equal(decryptField(row.business_phone_enc, keys, `installers.business_phone_enc:${installerId}`), '+234 803 123 4567');
  assert.equal(decryptField(row.business_address_enc, keys, `installers.business_address_enc:${installerId}`), '12 Example Road');
  assert.equal(row.service_area, 'Lagos');
});

test('optional identity review does not set the verified installer badge column', () => {
  const reviewed = fixture();
  reviewed.kyc = { status: 'Verified', reviewedAt: '2026-12-05T10:00:00.000Z' };
  assert.equal(buildLegacyInstallerRow(reviewed, { fieldKeys: keys, activeKid: 1 }).verified_at, null);

  reviewed.verifiedAt = '2026-12-20T02:00:00.000Z';
  assert.equal(buildLegacyInstallerRow(reviewed, { fieldKeys: keys, activeKid: 1 }).verified_at, reviewed.verifiedAt);
  reviewed.verifiedAt = 'invalid';
  assert.throws(() => buildLegacyInstallerRow(reviewed, { fieldKeys: keys, activeKid: 1 }), /installer verification timestamp is invalid/);
});

test('installer row conversion persists explicit data-use consent timestamp only when consent is enabled', () => {
  const optedIn = fixture();
  optedIn.dataUseConsent = true;
  optedIn.dataUseConsentAt = '2026-12-03T09:15:00.000Z';
  const row = buildLegacyInstallerRow(optedIn, { fieldKeys: keys, activeKid: 1 });
  assert.equal(row.data_use_consent, true);
  assert.equal(row.data_use_consent_at, optedIn.dataUseConsentAt);
  const optedOut = buildLegacyInstallerRow(fixture(), { fieldKeys: keys, activeKid: 1 });
  assert.equal(optedOut.data_use_consent, false);
  assert.equal(optedOut.data_use_consent_at, null);
  optedIn.dataUseConsentAt = 'invalid';
  assert.throws(() => buildLegacyInstallerRow(optedIn, { fieldKeys: keys, activeKid: 1 }), /data-use consent timestamp is invalid/);
});

test('installer row conversion refuses absent field encryption keys for business contacts', () => {
  assert.throws(() => buildLegacyInstallerRow(fixture()), /FIELD_KEYS/);
});

test('installer row conversion refuses stale or unparseable verification evidence', () => {
  const staleEmail = fixture();
  staleEmail.contactVerification.email.address = 'old@example.test';
  assert.throws(() => buildLegacyInstallerRow(staleEmail, { fieldKeys: keys, activeKid: 1 }), /does not match/);
  const badTimestamp = fixture();
  badTimestamp.contactVerification.phone.verifiedAt = 'yesterday';
  assert.throws(() => buildLegacyInstallerRow(badTimestamp, { fieldKeys: keys, activeKid: 1 }), /date is invalid/);
});
