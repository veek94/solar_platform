'use strict';

const { createDecipheriv } = require('node:crypto');
const { encryptField } = require('../security');
const { loadEncryptionKey } = require('../../store-crypto');

const RECORD_BYTES = 1_000_000;

function safeJson(value, label, maxBytes = RECORD_BYTES) {
  let serialized;
  try { serialized = JSON.stringify(value); } catch { throw new Error(`Legacy installer ${label} cannot be represented as JSON.`); }
  if (serialized === undefined || Buffer.byteLength(serialized) > maxBytes) throw new Error(`Legacy installer ${label} exceeds the safe storage limit.`);
  return serialized;
}

function encryptJson(value, label, installerId, fieldKeys, activeKid) {
  return encryptField(safeJson(value, label), fieldKeys, activeKid, `installer_account_state.${label}:${installerId}`);
}

function isoTimestamp(value, label, { allowEpoch = false } = {}) {
  if (value == null || value === '') return null;
  let candidate = value;
  if (allowEpoch && typeof value === 'number' && Number.isFinite(value)) {
    const date = new Date(value);
    if (!Number.isFinite(date.getTime())) throw new Error(`Legacy installer ${label} timestamp is invalid.`);
    candidate = date.toISOString();
  }
  if (typeof candidate !== 'string'
    || !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,9})?(?:Z|[+-]\d{2}:\d{2})$/i.test(candidate)
    || !Number.isFinite(Date.parse(candidate))
    || !Number.isFinite(Date.parse(`${candidate.slice(0, 10)}T00:00:00.000Z`))
    || new Date(`${candidate.slice(0, 10)}T00:00:00.000Z`).toISOString().slice(0, 10) !== candidate.slice(0, 10)) throw new Error(`Legacy installer ${label} timestamp is invalid.`);
  return candidate;
}

function requiredFieldKeys(fieldKeys, activeKid) {
  if (!Number.isInteger(Number(activeKid)) || !fieldKeys?.[Number(activeKid)]) {
    throw new Error('FIELD_KEYS and FIELD_KEY_ACTIVE are required to migrate installer security data.');
  }
}

function verifyLegacyKycDocuments(installerId, documents, dataEncryptionKey) {
  const key = loadEncryptionKey(dataEncryptionKey);
  if (!key) throw new Error('DATA_ENCRYPTION_KEY is required to verify legacy identity documents.');
  for (const document of documents) {
    const encrypted = document.encrypted;
    if (!encrypted || typeof encrypted.iv !== 'string' || !/^[A-Za-z0-9+/]{16}$/.test(encrypted.iv)
      || typeof encrypted.tag !== 'string' || !/^[A-Za-z0-9+/]{22}==$/.test(encrypted.tag)
      || typeof encrypted.data !== 'string' || !encrypted.data.length || encrypted.data.length > 5_600_000
      || encrypted.data.length % 4 !== 0
      || !/^(?:[A-Za-z0-9+/]{4})*(?:[A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=)?$/.test(encrypted.data)) {
      throw new Error('Legacy installer identity document encoding is invalid.');
    }
    const iv = Buffer.from(encrypted.iv, 'base64');
    const tag = Buffer.from(encrypted.tag, 'base64');
    const ciphertext = Buffer.from(encrypted.data, 'base64');
    if (iv.length !== 12 || iv.toString('base64') !== encrypted.iv
      || tag.length !== 16 || tag.toString('base64') !== encrypted.tag
      || !ciphertext.length || ciphertext.length > 4 * 1024 * 1024
      || ciphertext.toString('base64') !== encrypted.data) {
      throw new Error('Legacy installer identity document encoding is invalid.');
    }
    const decipher = createDecipheriv('aes-256-gcm', key, iv);
    decipher.setAAD(Buffer.from(`sunwise-kyc-v1:${installerId}:${document.slot}`, 'utf8'));
    decipher.setAuthTag(tag);
    let bytes;
    try { bytes = Buffer.concat([decipher.update(ciphertext), decipher.final()]); }
    catch { throw new Error('Legacy installer identity document cannot be authenticated with DATA_ENCRYPTION_KEY.'); }
    const pdf = document.contentType === 'application/pdf' && bytes.subarray(0, 5).toString('ascii') === '%PDF-';
    const jpeg = document.contentType === 'image/jpeg' && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff;
    const png = document.contentType === 'image/png' && bytes.subarray(0, 8).equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]));
    if (!bytes.length || bytes.length > 4 * 1024 * 1024 || (!pdf && !jpeg && !png)) {
      throw new Error('Legacy installer identity document content does not match its declared file type.');
    }
  }
}

function readInPersonIdentityReview(submission) {
  const statuses = ['Pending verification', 'Verified', 'Needs changes'];
  if (!statuses.includes(submission.status) || Object.keys(submission).some(key => !['method', 'status', 'submittedAt', 'reviewedAt', 'reviewerId'].includes(key))) {
    throw new Error('In-person identity review has invalid fields.');
  }
  const submittedAt = isoTimestamp(submission.submittedAt, 'identity request date');
  const reviewedAt = isoTimestamp(submission.reviewedAt, 'identity review date');
  const reviewerId = submission.reviewerId ?? null;
  const reviewerIdValid = typeof reviewerId === 'string' && /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i.test(reviewerId);
  if (!submittedAt || (reviewedAt && (!reviewerIdValid || Date.parse(reviewedAt) < Date.parse(submittedAt)))
    || (!reviewedAt && (reviewerId !== null || submission.status === 'Verified'))
    || (reviewedAt && submission.status === 'Pending verification')) {
    throw new Error('In-person identity review has invalid evidence.');
  }
  const expiresAt = new Date(Date.parse(reviewedAt || submittedAt) + 730 * 24 * 60 * 60 * 1000).toISOString();
  return { submittedAt, reviewedAt, reviewerId, expiresAt };
}

function buildLegacyInstallerState(installer, { fieldKeys, activeKid, dataEncryptionKey } = {}) {
  if (!installer || typeof installer !== 'object' || Array.isArray(installer) || typeof installer.id !== 'string') {
    throw new Error('Legacy installer security state is invalid.');
  }
  const account = {
    installer_id: installer.id,
    password_reset_hash: null,
    password_reset_expires_at: null,
    contact_challenges_enc: null,
    whatsapp_consent_enc: null,
    whatsapp_inbox_enc: null
  };
  const reset = installer.passwordReset;
  if (reset != null) {
    if (!reset || !/^[a-f0-9]{64}$/i.test(String(reset.hash || ''))) throw new Error('Legacy installer password-reset state is invalid.');
    account.password_reset_hash = Buffer.from(reset.hash, 'hex');
    account.password_reset_expires_at = isoTimestamp(reset.expiresAt, 'password-reset expiry', { allowEpoch: true });
    if (!account.password_reset_expires_at) throw new Error('Legacy installer password-reset expiry is missing.');
  }
  if (installer.contactVerificationChallenges != null) {
    if (!installer.contactVerificationChallenges || typeof installer.contactVerificationChallenges !== 'object'
      || Array.isArray(installer.contactVerificationChallenges)) throw new Error('Legacy installer contact challenges are invalid.');
    requiredFieldKeys(fieldKeys, activeKid);
    account.contact_challenges_enc = encryptJson(installer.contactVerificationChallenges, 'contact_challenges_enc', installer.id, fieldKeys, activeKid);
  }
  if (installer.whatsappAiConsent != null) {
    if (!installer.whatsappAiConsent || typeof installer.whatsappAiConsent !== 'object'
      || Array.isArray(installer.whatsappAiConsent)) throw new Error('Legacy installer WhatsApp consent is invalid.');
    requiredFieldKeys(fieldKeys, activeKid);
    account.whatsapp_consent_enc = encryptJson(installer.whatsappAiConsent, 'whatsapp_consent_enc', installer.id, fieldKeys, activeKid);
  }
  if (installer.whatsappInbox != null) {
    if (!Array.isArray(installer.whatsappInbox) || installer.whatsappInbox.length > 100) throw new Error('Legacy installer WhatsApp inbox is invalid.');
    requiredFieldKeys(fieldKeys, activeKid);
    account.whatsapp_inbox_enc = encryptJson(installer.whatsappInbox, 'whatsapp_inbox_enc', installer.id, fieldKeys, activeKid);
  }

  const submission = installer.kyc;
  if (submission == null) return { accountState: account, identitySubmission: null };
  if (!submission || typeof submission !== 'object' || Array.isArray(submission)) throw new Error('Legacy installer identity submission is invalid.');
  if (!['Pending verification', 'Verified', 'Needs changes'].includes(submission.status)) throw new Error('Legacy installer identity submission status is invalid.');
  if (submission.method === 'in-person') {
    const { submittedAt, reviewedAt, reviewerId, expiresAt } = readInPersonIdentityReview(submission);
    requiredFieldKeys(fieldKeys, activeKid);
    return { accountState: account, identitySubmission: {
      installer_id: installer.id,
      status: submission.status,
      document_type: 'In-person review',
      submitted_at: submittedAt,
      expires_at: expiresAt,
      reviewed_at: reviewedAt,
      review_metadata_enc: encryptField(safeJson({ method: 'in-person', reviewerId }, 'identity review metadata'), fieldKeys, activeKid, `installer_identity_submissions.review_metadata_enc:${installer.id}`),
      documents_enc: encryptField('[]', fieldKeys, activeKid, `installer_identity_submissions.documents_enc:${installer.id}`)
    } };
  }
  if (typeof submission.documentType !== 'string' || !submission.documentType.trim() || submission.documentType.length > 80) throw new Error('Legacy installer identity document type is invalid.');
  if (!Array.isArray(submission.documents) || !submission.documents.length || submission.documents.length > 2) throw new Error('Legacy installer identity documents are invalid.');
  if (submission.reviewNote != null && (typeof submission.reviewNote !== 'string' || submission.reviewNote.length > 500)) throw new Error('Legacy installer identity review note is invalid.');
  if (submission.reviewedBy != null && (typeof submission.reviewedBy !== 'string' || submission.reviewedBy.length > 254)) throw new Error('Legacy installer identity reviewer is invalid.');
  const slots = new Set();
  for (const document of submission.documents) {
    if (!document || typeof document !== 'object' || Array.isArray(document)
      || !['front', 'back'].includes(document.slot) || slots.has(document.slot)
      || typeof document.name !== 'string' || !document.name.trim() || document.name.length > 100
      || !['application/pdf', 'image/jpeg', 'image/png'].includes(document.contentType)
      || !document.encrypted || typeof document.encrypted !== 'object'
      || !/^[A-Za-z0-9+/]{16}$/.test(String(document.encrypted.iv || ''))
      || !/^[A-Za-z0-9+/]{22}==$/.test(String(document.encrypted.tag || ''))
      || !String(document.encrypted.data || '').length || document.encrypted.data.length > 5_600_000 || document.encrypted.data.length % 4 !== 0
      || !/^(?:[A-Za-z0-9+/]{4})*(?:[A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=)?$/.test(String(document.encrypted.data || ''))
      || Buffer.from(document.encrypted.iv, 'base64').length !== 12
      || Buffer.from(document.encrypted.tag, 'base64').length !== 16
      || Buffer.from(document.encrypted.data, 'base64').toString('base64') !== document.encrypted.data) throw new Error('Legacy installer identity document cannot be preserved safely.');
    slots.add(document.slot);
  }
  if (!slots.has('front')) throw new Error('Legacy installer identity front document is missing.');
  verifyLegacyKycDocuments(installer.id, submission.documents, dataEncryptionKey);
  const submittedAt = isoTimestamp(submission.submittedAt, 'identity submission date');
  if (!submittedAt) throw new Error('Legacy installer identity submission date is missing.');
  const expiresAt = isoTimestamp(submission.expiresAt, 'identity expiry');
  const reviewedAt = isoTimestamp(submission.reviewedAt, 'identity review date');
  if (submission.status === 'Verified' && (!reviewedAt || !submission.reviewedBy)) throw new Error('Verified installer identity review evidence is incomplete.');
  requiredFieldKeys(fieldKeys, activeKid);
  const identitySubmission = {
    installer_id: installer.id,
    status: submission.status,
    document_type: submission.documentType.trim(),
    submitted_at: submittedAt,
    expires_at: expiresAt,
    reviewed_at: reviewedAt,
    review_metadata_enc: encryptField(safeJson({
      reviewNote: typeof submission.reviewNote === 'string' ? submission.reviewNote.slice(0, 500) : '',
      reviewedBy: typeof submission.reviewedBy === 'string' ? submission.reviewedBy.slice(0, 254) : ''
    }, 'identity review metadata'), fieldKeys, activeKid, `installer_identity_submissions.review_metadata_enc:${installer.id}`),
    documents_enc: encryptField(safeJson(submission.documents, 'identity documents', 12_000_000), fieldKeys, activeKid, `installer_identity_submissions.documents_enc:${installer.id}`)
  };
  return { accountState: account, identitySubmission };
}

module.exports = { buildLegacyInstallerState, verifyLegacyKycDocuments, readInPersonIdentityReview };
