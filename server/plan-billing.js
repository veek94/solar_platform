'use strict';

const crypto = require('node:crypto');

const DEFAULT_PRICING = Object.freeze({
  free_max_active_projects: 3,
  pro_monthly_kobo: 1500000,
  pro_yearly_kobo: 15000000,
  payment_fee_bps: 75,
  founding_slots_total: 10,
  founding_free_days: 60
});

const PRICING_KEYS = Object.freeze(Object.keys(DEFAULT_PRICING));
const DATE_PATTERN = /^\d{4}-\d{2}-\d{2}$/;

function validateIsoDate(value, field, { nullable = false } = {}) {
  if (nullable && value === null) return null;
  if (typeof value !== 'string' || !DATE_PATTERN.test(value)) throw new Error(`${field} must be a YYYY-MM-DD date${nullable ? ' or null' : ''}.`);
  const date = new Date(`${value}T00:00:00.000Z`);
  if (!Number.isFinite(date.getTime()) || date.toISOString().slice(0, 10) !== value) throw new Error(`${field} must be a valid calendar date.`);
  return value;
}

function validatePricingConfig(value) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error('Pricing config must be an object.');
  const unsupported = Object.keys(value).filter(key => !PRICING_KEYS.includes(key));
  const missing = PRICING_KEYS.filter(key => !Object.hasOwn(value, key));
  if (unsupported.length || missing.length) throw new Error(`Pricing config must contain exactly the supported fields${unsupported.length ? `; unsupported: ${unsupported.join(', ')}` : ''}${missing.length ? `; missing: ${missing.join(', ')}` : ''}.`);
  const config = {};
  for (const key of PRICING_KEYS) {
    const raw = value[key];
    if (!Number.isSafeInteger(raw) || raw < 0) throw new Error(`${key} must be a non-negative safe integer.`);
    config[key] = raw;
  }
  if (config.free_max_active_projects < 1 || config.free_max_active_projects > 1000) throw new Error('free_max_active_projects must be between 1 and 1000.');
  if (config.pro_monthly_kobo < 1 || config.pro_yearly_kobo < 1) throw new Error('Pro subscription prices must be positive amounts in kobo.');
  if (config.payment_fee_bps > 10000) throw new Error('payment_fee_bps must not exceed 10000.');
  if (config.founding_slots_total > 10000 || config.founding_free_days > 3650) throw new Error('Founding programme settings exceed supported limits.');
  return config;
}

function pricingConfigOrDefault(value) {
  return validatePricingConfig(value || { ...DEFAULT_PRICING });
}

function adminTokenMatches(configuredToken, suppliedToken) {
  if (typeof configuredToken !== 'string' || configuredToken.length < 32 || typeof suppliedToken !== 'string' || !suppliedToken) return false;
  const expected = crypto.createHash('sha256').update(configuredToken, 'utf8').digest();
  const supplied = crypto.createHash('sha256').update(suppliedToken, 'utf8').digest();
  return crypto.timingSafeEqual(expected, supplied);
}

function parsePlanAssignment(value) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error('Plan assignment must be an object.');
  const allowed = ['plan', 'paidThrough', 'foundingPriceKobo', 'foundingPriceUntil'];
  const unsupported = Object.keys(value).filter(key => !allowed.includes(key));
  if (unsupported.length) throw new Error(`Plan assignment contains unsupported fields: ${unsupported.join(', ')}.`);
  if (!Object.hasOwn(value, 'plan') || !['free', 'pro', 'founding'].includes(value.plan)) throw new Error('plan must be free, pro, or founding.');
  if (!Object.hasOwn(value, 'paidThrough')) throw new Error('paidThrough is required; use null for Free.');
  const paidThrough = validateIsoDate(value.paidThrough, 'paidThrough', { nullable: true });
  const foundingPriceKobo = value.foundingPriceKobo ?? null;
  const foundingPriceUntil = value.foundingPriceUntil ?? null;
  if (foundingPriceKobo !== null && (!Number.isSafeInteger(foundingPriceKobo) || foundingPriceKobo < 1)) throw new Error('foundingPriceKobo must be a positive safe integer in kobo or null.');
  if (foundingPriceUntil !== null) validateIsoDate(foundingPriceUntil, 'foundingPriceUntil');
  if (value.plan === 'free' && (paidThrough !== null || foundingPriceKobo !== null || foundingPriceUntil !== null)) throw new Error('Free plan assignments must clear paid-through and founding price fields.');
  if (value.plan === 'pro' && !paidThrough) throw new Error('Pro assignments require paidThrough.');
  if (value.plan === 'founding' && (!paidThrough || !foundingPriceKobo || !foundingPriceUntil)) throw new Error('Founding assignments require paidThrough, foundingPriceKobo, and foundingPriceUntil.');
  if ((foundingPriceKobo === null) !== (foundingPriceUntil === null)) throw new Error('Founding price and lock date must be provided together.');
  if (value.plan !== 'founding' && (foundingPriceKobo !== null || foundingPriceUntil !== null)) throw new Error('Founding price fields can only be set for the founding plan.');
  return { plan: value.plan, paidThrough, foundingPriceKobo, foundingPriceUntil };
}

function effectivePlan(plan, paidThrough, today = new Date().toISOString().slice(0, 10)) {
  if (plan === 'pro' && (typeof paidThrough !== 'string' || !DATE_PATTERN.test(paidThrough) || paidThrough < today)) return 'free';
  return ['free', 'pro', 'founding'].includes(plan) ? plan : 'free';
}

function canImportCatalogWithAi(installer, today = new Date().toISOString().slice(0, 10)) {
  if (!['pro', 'founding'].includes(installer?.plan)) return false;
  try {
    return validateIsoDate(installer.paidThrough, 'paidThrough') >= today;
  } catch {
    return false;
  }
}

function monthlyPlanPrice(installer, pricing, today = new Date().toISOString().slice(0, 10)) {
  const config = pricingConfigOrDefault(pricing);
  if (installer?.plan === 'founding'
    && Number.isSafeInteger(installer.foundingPriceKobo)
    && typeof installer.foundingPriceUntil === 'string'
    && DATE_PATTERN.test(installer.foundingPriceUntil)
    && installer.foundingPriceUntil >= today) return installer.foundingPriceKobo;
  return config.pro_monthly_kobo;
}

function adminBearerToken(req) {
  const authorization = String(req?.headers?.authorization || '');
  const match = /^Bearer ([^\s]+)$/.exec(authorization);
  return match ? match[1] : '';
}

module.exports = {
  DEFAULT_PRICING,
  PRICING_KEYS,
  validatePricingConfig,
  pricingConfigOrDefault,
  adminTokenMatches,
  parsePlanAssignment,
  effectivePlan,
  canImportCatalogWithAi,
  monthlyPlanPrice,
  adminBearerToken
};
