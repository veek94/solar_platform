'use strict';

const { serializePasswordCredential, encryptField } = require('../security');
const { normalizeNgPhone } = require('../../shared/utils');

function isoTimestamp(value) {
  return typeof value === 'string'
    && /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,9})?(?:Z|[+-]\d{2}:\d{2})$/i.test(value)
    && Number.isFinite(Date.parse(`${value.slice(0, 10)}T00:00:00.000Z`))
    && new Date(`${value.slice(0, 10)}T00:00:00.000Z`).toISOString().slice(0, 10) === value.slice(0, 10)
    && Number.isFinite(Date.parse(value))
    ? value
    : null;
}

function buildLegacyInstallerRow(installer, { fieldKeys, activeKid } = {}) {
  if (!installer || typeof installer !== 'object' || Array.isArray(installer)) throw new Error('Legacy installer record is invalid.');
  const id = String(installer.id || '');
  if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(id)) throw new Error('Legacy installer ID is invalid.');
  const email = String(installer.email || '').trim().toLowerCase();
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) || email.length > 254) throw new Error('Legacy installer email is invalid.');

  let passwordHash;
  try { passwordHash = serializePasswordCredential(installer); }
  catch { throw new Error('Legacy installer password credential cannot be represented safely.'); }

  const profile = installer.businessProfile && typeof installer.businessProfile === 'object' ? installer.businessProfile : {};
  const installerName = String(installer.name || '').trim();
  const businessName = String(profile.businessName || installerName).trim();
  if (!installerName || installerName.length > 100) throw new Error('Legacy installer name is missing or invalid.');
  if (!businessName || businessName.length > 120) throw new Error('Legacy business name is missing or invalid.');

  const verification = installer.contactVerification || {};
  const emailContact = verification.email;
  const phoneContact = verification.phone;
  const phone = String(profile.phone || '').trim();
  if (emailContact?.verifiedAt && emailContact.address !== installer.email) throw new Error('Legacy email verification target does not match the account email.');
  if (phoneContact?.verifiedAt && phoneContact.number !== phone) throw new Error('Legacy phone verification target does not match the business phone.');
  const emailVerifiedAt = emailContact?.verifiedAt ? isoTimestamp(emailContact.verifiedAt) : null;
  const phoneVerifiedAt = phoneContact?.verifiedAt ? isoTimestamp(phoneContact.verifiedAt) : null;
  if (emailContact?.verifiedAt && !emailVerifiedAt) throw new Error('Legacy email verification date is invalid.');
  if (phoneContact?.verifiedAt && !phoneVerifiedAt) throw new Error('Legacy phone verification date is invalid.');
  const address = String(profile.address || '').trim();
  const serviceArea = String(profile.serviceArea || '').trim();
  if ((phone || address) && (!fieldKeys?.[Number(activeKid)] || !Number.isInteger(Number(activeKid)))) {
    throw new Error('FIELD_KEYS and FIELD_KEY_ACTIVE are required to migrate installer business contacts.');
  }
  const encrypted = (value, column) => value
    ? encryptField(value, fieldKeys, activeKid, `installers.${column}:${id}`)
    : null;

  return {
    id,
    email,
    password_hash: passwordHash,
    installer_name: installerName,
    business_name: businessName,
    business_phone_enc: encrypted(phone, 'business_phone_enc'),
    business_address_enc: encrypted(address, 'business_address_enc'),
    service_area: serviceArea || null,
    city: null,
    state_code: null,
    whatsapp_e164: normalizeNgPhone(phone),
    plan: ['free', 'pro', 'founding'].includes(installer.plan) ? installer.plan : 'free',
    email_verified_at: emailVerifiedAt,
    phone_verified_at: phoneVerifiedAt,
    data_use_consent: installer.dataUseConsent === true
  };
}

module.exports = { buildLegacyInstallerRow };
