'use strict';

const PUBLIC_EVENT_NAMES = Object.freeze([
  'landing_view', 'cta_start_free', 'cta_whatsapp', 'pricing_view', 'signup_completed', 'first_quote_sent'
]);

function textField(value, field, maxLength, { required = false } = {}) {
  if (typeof value !== 'string') throw new Error(`${field} must be text.`);
  const normalized = value.trim();
  if (required && !normalized) throw new Error(`${field} is required.`);
  if (normalized.length > maxLength) throw new Error(`${field} is too long.`);
  return normalized;
}

function validateProofEntries(value) {
  if (!Array.isArray(value) || value.length > 100) throw new Error('Proof config must be an array of at most 100 entries.');
  return value.map((entry, index) => {
    if (!entry || typeof entry !== 'object' || Array.isArray(entry)) throw new Error(`Proof entry ${index + 1} must be an object.`);
    const allowed = ['displayName', 'role', 'statement', 'verified', 'permission'];
    const unsupported = Object.keys(entry).filter(key => !allowed.includes(key));
    if (unsupported.length) throw new Error(`Proof entry ${index + 1} has unsupported fields: ${unsupported.join(', ')}.`);
    if (typeof entry.verified !== 'boolean' || typeof entry.permission !== 'boolean') throw new Error(`Proof entry ${index + 1} requires verified and permission booleans.`);
    return {
      displayName: textField(entry.displayName, `proof[${index}].displayName`, 100, { required: true }),
      role: textField(entry.role, `proof[${index}].role`, 120),
      statement: textField(entry.statement, `proof[${index}].statement`, 600, { required: true }),
      verified: entry.verified,
      permission: entry.permission
    };
  });
}

function verifiedProofEntries(value) {
  return validateProofEntries(value || []).filter(entry => entry.verified && entry.permission);
}

function validatePublicBusiness(value) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error('Public business details must be an object.');
  const allowed = ['registeredName', 'registrationNumber', 'businessAddress', 'contactEmail', 'whatsappE164', 'privacyUrl', 'termsUrl'];
  const unsupported = Object.keys(value).filter(key => !allowed.includes(key));
  if (unsupported.length) throw new Error(`Public business details have unsupported fields: ${unsupported.join(', ')}.`);
  const result = {
    registeredName: textField(value.registeredName, 'registeredName', 140, { required: true }),
    registrationNumber: textField(value.registrationNumber, 'registrationNumber', 80, { required: true }),
    businessAddress: textField(value.businessAddress, 'businessAddress', 240, { required: true }),
    contactEmail: textField(value.contactEmail, 'contactEmail', 254, { required: true }).toLowerCase(),
    whatsappE164: textField(value.whatsappE164, 'whatsappE164', 20, { required: true }),
    privacyUrl: textField(value.privacyUrl, 'privacyUrl', 500, { required: true }),
    termsUrl: textField(value.termsUrl, 'termsUrl', 500, { required: true })
  };
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(result.contactEmail)) throw new Error('contactEmail must be a valid email address.');
  if (!/^\+[1-9]\d{7,14}$/.test(result.whatsappE164)) throw new Error('whatsappE164 must be an international phone number in E.164 format.');
  for (const field of ['privacyUrl', 'termsUrl']) {
    let url;
    try { url = new URL(result[field]); } catch {}
    if (!url || url.protocol !== 'https:' || url.username || url.password) throw new Error(`${field} must be a public HTTPS URL.`);
  }
  return result;
}

function publicBusinessOrNull(value) {
  if (!value) return null;
  try { return validatePublicBusiness(value); }
  catch { return null; }
}

function foundingSlotsRemaining(total, installers) {
  const limit = Number.isSafeInteger(total) && total >= 0 ? total : 0;
  const claimed = Array.isArray(installers) ? installers.filter(item => item?.plan === 'founding').length : 0;
  return Math.max(0, limit - claimed);
}

function validatePublicEvent(value) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error('Event body must be an object.');
  const keys = Object.keys(value);
  const validSource = value.name === 'landing_view' && typeof value.source === 'string'
    && ['direct', 'search', 'social', 'whatsapp', 'referral', 'unknown'].includes(value.source);
  if (!(keys.length === 1 && keys[0] === 'name') && !(keys.length === 2 && keys.includes('name') && keys.includes('source') && validSource))
    throw new Error('Only the event name and an optional supported traffic source are accepted; personal or customer data is not collected.');
  if (!PUBLIC_EVENT_NAMES.includes(value.name)) throw new Error('Unknown public event.');
  return value.name;
}

module.exports = { PUBLIC_EVENT_NAMES, validateProofEntries, verifiedProofEntries, validatePublicBusiness, publicBusinessOrNull, foundingSlotsRemaining, validatePublicEvent };
