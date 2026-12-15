'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { createCipheriv } = require('node:crypto');
const { buildLegacyInstallerState } = require('../server/db/legacy-installer-state');
const { decryptField } = require('../server/security');

const installerId = '2a8db0b4-d301-41d8-a42e-cc86095c24ce';
const keys = { 1: Buffer.alloc(32, 7) };
const dataKey = Buffer.alloc(32, 9);
const dataEncryptionKey = dataKey.toString('base64');
const options = { fieldKeys: keys, activeKid: 1, dataEncryptionKey };

function encryptedDocument(slot = 'front') {
  const iv = Buffer.alloc(12, slot === 'front' ? 1 : 2);
  const bytes = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);
  const cipher = createCipheriv('aes-256-gcm', dataKey, iv);
  cipher.setAAD(Buffer.from(`sunwise-kyc-v1:${installerId}:${slot}`, 'utf8'));
  const encrypted = Buffer.concat([cipher.update(bytes), cipher.final()]);
  return {
    slot,
    name: `${slot}.png`,
    contentType: 'image/png',
    encrypted: {
      iv: iv.toString('base64'),
      tag: cipher.getAuthTag().toString('base64'),
      data: encrypted.toString('base64')
    }
  };
}

test('installer security state preserves reset, contact, and WhatsApp data only in protected forms', () => {
  const installer = {
    id: installerId,
    passwordReset: { hash: 'a'.repeat(64), expiresAt: Date.parse('2026-12-15T12:00:00.000Z') },
    contactVerificationChallenges: { email: { target: 'private@example.test', code: '735193', expiresAt: 1797336000000 } },
    whatsappAiConsent: { accepted: true, acceptedAt: '2026-12-01T00:00:00.000Z' },
    whatsappInbox: [{ id: 'wamid-secret', message: 'Private customer survey details', receivedAt: '2026-12-01T00:00:00.000Z', status: 'new' }]
  };
  const { accountState } = buildLegacyInstallerState(installer, options);
  assert.equal(accountState.password_reset_hash.length, 32);
  assert.equal(accountState.password_reset_expires_at, '2026-12-15T12:00:00.000Z');
  assert.deepEqual(JSON.parse(decryptField(accountState.contact_challenges_enc, keys, `installer_account_state.contact_challenges_enc:${installerId}`)), installer.contactVerificationChallenges);
  assert.deepEqual(JSON.parse(decryptField(accountState.whatsapp_consent_enc, keys, `installer_account_state.whatsapp_consent_enc:${installerId}`)), installer.whatsappAiConsent);
  assert.deepEqual(JSON.parse(decryptField(accountState.whatsapp_inbox_enc, keys, `installer_account_state.whatsapp_inbox_enc:${installerId}`)), installer.whatsappInbox);
  assert.doesNotMatch(JSON.stringify(accountState), /private@example\.test|735193|Private customer survey details/);
});

test('KYC state wraps encrypted ID documents and keeps reviewer notes encrypted', () => {
  const installer = {
    id: installerId,
    kyc: {
      status: 'Verified', documentType: 'National ID (NIN)', submittedAt: '2026-12-01T10:00:00.000Z',
      expiresAt: '2028-11-30T10:00:00.000Z', reviewedAt: '2026-12-02T10:00:00.000Z',
      reviewedBy: 'reviewer@example.test', reviewNote: '', documents: [encryptedDocument()]
    }
  };
  const { identitySubmission } = buildLegacyInstallerState(installer, options);
  assert.equal(identitySubmission.status, 'Verified');
  assert.deepEqual(JSON.parse(decryptField(identitySubmission.review_metadata_enc, keys, `installer_identity_submissions.review_metadata_enc:${installerId}`)), {
    reviewNote: '', reviewedBy: 'reviewer@example.test'
  });
  const documentEnvelope = JSON.parse(decryptField(identitySubmission.documents_enc, keys, `installer_identity_submissions.documents_enc:${installerId}`));
  assert.equal(documentEnvelope[0].encrypted.data, encryptedDocument().encrypted.data);
  assert.doesNotMatch(JSON.stringify(identitySubmission), /reviewer@example\.test|encrypted-id-payload/);
});

test('in-person decisions survive the relational backfill without document data', () => {
  const reviewerId = 'cd86b51e-bb64-4bd4-a3aa-6a0fae654f48';
  const reviewedAt = '2026-12-02T10:00:00.000Z';
  const kyc = { method: 'in-person', status: 'Verified', submittedAt: '2026-12-01T10:00:00.000Z', reviewedAt, reviewerId };
  const { identitySubmission } = buildLegacyInstallerState({ id: installerId, kyc }, options);
  assert.equal(identitySubmission.document_type, 'In-person review');
  assert.equal(Date.parse(identitySubmission.expires_at) - Date.parse(reviewedAt), 730 * 24 * 60 * 60 * 1000);
  assert.deepEqual(JSON.parse(decryptField(identitySubmission.review_metadata_enc, keys, `installer_identity_submissions.review_metadata_enc:${installerId}`)), { method: 'in-person', reviewerId });
  assert.equal(decryptField(identitySubmission.documents_enc, keys, `installer_identity_submissions.documents_enc:${installerId}`), '[]');
  assert.throws(() => buildLegacyInstallerState({ id: installerId, kyc: { ...kyc, documents: [] } }, options), /invalid fields/);
});

test('malformed KYC documents and incomplete verified review evidence fail closed', () => {
  const malformed = { id: installerId, kyc: { status: 'Pending verification', documentType: 'National ID (NIN)', submittedAt: '2026-12-01T10:00:00.000Z', documents: [encryptedDocument()] } };
  malformed.kyc.documents[0].encrypted.tag = 'bad-tag';
  assert.throws(() => buildLegacyInstallerState(malformed, options), /cannot be preserved safely/);

  const unreviewed = { id: installerId, kyc: { status: 'Verified', documentType: 'National ID (NIN)', submittedAt: '2026-12-01T10:00:00.000Z', documents: [encryptedDocument()] } };
  assert.throws(() => buildLegacyInstallerState(unreviewed, options), /review evidence is incomplete/);
});

test('KYC migration authenticates source documents and validates their declared file type', () => {
  const pending = {
    id: installerId,
    kyc: {
      status: 'Pending verification', documentType: 'National ID (NIN)', submittedAt: '2026-12-01T10:00:00.000Z',
      documents: [encryptedDocument()]
    }
  };
  assert.doesNotThrow(() => buildLegacyInstallerState(pending, options));
  assert.throws(() => buildLegacyInstallerState(pending, { ...options, dataEncryptionKey: Buffer.alloc(32, 8).toString('base64') }), /cannot be authenticated/);

  const wrongType = structuredClone(pending);
  wrongType.kyc.documents[0].contentType = 'application/pdf';
  assert.throws(() => buildLegacyInstallerState(wrongType, options), /does not match its declared file type/);
  assert.throws(() => buildLegacyInstallerState(pending, { fieldKeys: keys, activeKid: 1 }), /DATA_ENCRYPTION_KEY/);
});

test('KYC migration rejects oversized ciphertext before decoding it', () => {
  const pending = {
    id: installerId,
    kyc: {
      status: 'Pending verification', documentType: 'National ID (NIN)', submittedAt: '2026-12-01T10:00:00.000Z',
      documents: [encryptedDocument()]
    }
  };
  pending.kyc.documents[0].encrypted.data = 'A'.repeat(5_600_004);
  assert.throws(() => buildLegacyInstallerState(pending, options), /cannot be preserved safely/);
});

test('protected account state requires field-encryption keys whenever private state exists', () => {
  assert.throws(() => buildLegacyInstallerState({ id: installerId, whatsappInbox: [] }), /FIELD_KEYS/);
});
