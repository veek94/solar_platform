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

function isoDate(value, label) {
  if (value == null || value === '') return null;
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)
    || !Number.isFinite(Date.parse(`${value}T00:00:00.000Z`))
    || new Date(`${value}T00:00:00.000Z`).toISOString().slice(0, 10) !== value) {
    throw new Error(`Legacy installer ${label} date is invalid.`);
  }
  return value;
}

function timestamp(value, label) {
  if (value == null || value === '') return null;
  let normalized = value;
  if (typeof value === 'number') {
    const date = new Date(value);
    if (!Number.isFinite(date.getTime())) throw new Error(`Legacy installer ${label} timestamp is invalid.`);
    normalized = date.toISOString();
  }
  const parsed = isoTimestamp(normalized);
  if (!parsed) throw new Error(`Legacy installer ${label} timestamp is invalid.`);
  return parsed;
}

function boundedText(value, label, maxLength) {
  if (value == null || value === '') return null;
  if (typeof value !== 'string' || value.trim().length > maxLength || /[\u0000-\u001f]/.test(value)) {
    throw new Error(`Legacy installer ${label} is invalid.`);
  }
  return value.trim() || null;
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

  const plan = installer.plan || 'free';
  if (!['free', 'pro', 'founding'].includes(plan)) throw new Error('Legacy installer plan is invalid.');
  const paidThrough = isoDate(installer.paidThrough, 'paid-through');
  const foundingPriceUntil = isoDate(installer.foundingPriceUntil, 'founding-price expiry');
  const foundingPriceKobo = installer.foundingPriceKobo == null || installer.foundingPriceKobo === '' ? null : Number(installer.foundingPriceKobo);
  if (foundingPriceKobo !== null && (!Number.isSafeInteger(foundingPriceKobo) || foundingPriceKobo < 1)) {
    throw new Error('Legacy installer founding price is invalid.');
  }
  if ((foundingPriceKobo === null) !== (foundingPriceUntil === null)) {
    throw new Error('Legacy installer founding price and expiry must be preserved together.');
  }
  const rates = installer.rates ?? profile.rates;
  if (rates != null && (!rates || typeof rates !== 'object' || Array.isArray(rates) || Buffer.byteLength(JSON.stringify(rates)) > 100_000)) {
    throw new Error('Legacy installer rates are invalid.');
  }
  const marginFloor = installer.marginFloor ?? profile.marginFloor;
  if (marginFloor != null && (!Number.isFinite(Number(marginFloor)) || Number(marginFloor) < 0 || Number(marginFloor) > 1)) {
    throw new Error('Legacy installer margin floor is invalid.');
  }
  const version = installer.version == null ? 1 : Number(installer.version);
  if (!Number.isInteger(version) || version < 1 || version > 2_147_483_647) throw new Error('Legacy installer version is invalid.');
  const createdAt = timestamp(installer.createdAt, 'creation');
  if (!createdAt) throw new Error('Legacy installer creation timestamp is missing.');
  const verifiedAt = installer.kyc?.status === 'Verified' ? timestamp(installer.kyc.reviewedAt, 'identity verification') : null;
  if (installer.kyc?.status === 'Verified' && !verifiedAt) throw new Error('Legacy installer identity verification timestamp is missing.');

  return {
    id,
    email,
    password_hash: passwordHash,
    installer_name: installerName,
    business_name: businessName,
    business_phone_enc: encrypted(phone, 'business_phone_enc'),
    business_address_enc: encrypted(address, 'business_address_enc'),
    service_area: boundedText(serviceArea, 'service area', 300),
    city: boundedText(profile.city, 'city', 120),
    state_code: boundedText(profile.stateCode, 'state code', 20),
    registration_number: boundedText(profile.registrationNumber || installer.registrationNumber, 'registration number', 120),
    referral_code: boundedText(installer.referralCode, 'referral code', 120),
    slug: boundedText(installer.slug, 'public profile slug', 120),
    show_public_profile: installer.showPublicProfile === true,
    rates: rates == null ? undefined : JSON.stringify(rates),
    margin_floor: marginFloor == null ? null : Number(marginFloor),
    whatsapp_e164: normalizeNgPhone(phone),
    plan,
    plan_started_at: timestamp(installer.planStartedAt, 'plan start'),
    paid_through: paidThrough,
    founding_price_kobo: foundingPriceKobo,
    founding_price_until: foundingPriceUntil,
    email_verified_at: emailVerifiedAt,
    phone_verified_at: phoneVerifiedAt,
    verified_at: verifiedAt,
    data_use_consent: installer.dataUseConsent === true,
    data_use_consent_at: installer.dataUseConsent === true ? timestamp(installer.dataUseConsentAt, 'data-use consent') : null,
    version,
    created_at: createdAt,
    first_quote_reached_customer_at: timestamp(installer.firstQuoteReachedCustomerAt, 'first quote access')
  };
}

module.exports = { buildLegacyInstallerRow };
