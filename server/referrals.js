'use strict';

const crypto = require('node:crypto');

const REFERRAL_REWARD_DAYS = 30;
const REFERRAL_CODE_PATTERN = /^[A-Z0-9][A-Z0-9-]{4,30}[A-Z0-9]$/;
const SUPPORTED_PLANS = new Set(['free', 'pro', 'founding']);

function normalizeReferralCode(value) {
  if (value == null || value === '') return '';
  if (typeof value !== 'string') throw new Error('Referral code must be text.');
  const code = value.trim().toUpperCase();
  if (!REFERRAL_CODE_PATTERN.test(code)) throw new Error('Enter a valid referral code or leave the field empty.');
  return code;
}

function generateReferralCode(installers, randomBytes = crypto.randomBytes) {
  if (!Array.isArray(installers) || typeof randomBytes !== 'function') throw new Error('Referral-code dependencies are invalid.');
  const used = new Set(installers.map(item => String(item?.referralCode || '').toUpperCase()).filter(Boolean));
  for (let attempt = 0; attempt < 20; attempt++) {
    const code = `SW-${randomBytes(6).toString('hex').toUpperCase()}`;
    if (!used.has(code)) return code;
  }
  throw new Error('A unique referral code could not be generated. Try again.');
}

function registerReferral(data, installer, rawCode, now = Date.now()) {
  if (!data || !Array.isArray(data.installers) || !installer || typeof installer.id !== 'string') {
    throw new Error('Referral registration data is invalid.');
  }
  const code = normalizeReferralCode(rawCode);
  const referrer = code
    ? data.installers.find(account => String(account.referralCode || '').toUpperCase() === code)
    : null;
  if (code && !referrer) throw new Error('That referral code was not found. Check it or leave the field empty.');
  if (referrer && (referrer.id === installer.id || String(referrer.email || '').trim().toLowerCase() === String(installer.email || '').trim().toLowerCase())) {
    throw new Error('You cannot use your own referral code.');
  }
  if (referrer && (data.referrals || []).some(item => item?.referredId === installer.id)) {
    throw new Error('This account already has a referral.');
  }

  installer.referralCode = installer.referralCode || generateReferralCode(data.installers);
  if (!referrer) return { referralCode: installer.referralCode, referral: null };
  const referral = {
    id: crypto.randomUUID(),
    referrerId: referrer.id,
    referredId: installer.id,
    createdAt: new Date(now).toISOString(),
    creditedAt: null
  };
  data.referrals = Array.isArray(data.referrals) ? data.referrals : [];
  data.referrals.push(referral);
  return { referralCode: installer.referralCode, referral };
}

function validIsoDay(value) {
  return typeof value === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(value)
    && Number.isFinite(Date.parse(`${value}T00:00:00.000Z`))
    && new Date(`${value}T00:00:00.000Z`).toISOString().slice(0, 10) === value;
}

function dayAfterDays(day, count) {
  const date = new Date(`${day}T00:00:00.000Z`);
  date.setUTCDate(date.getUTCDate() + count);
  return date.toISOString().slice(0, 10);
}

function referralPlanCredit(installer, today, days = REFERRAL_REWARD_DAYS) {
  const plan = SUPPORTED_PLANS.has(installer?.plan) ? installer.plan : 'free';
  const paidThrough = validIsoDay(installer?.paidThrough) ? installer.paidThrough : null;
  const baseDay = paidThrough && paidThrough >= today ? paidThrough : today;
  const after = {
    plan: plan === 'free' ? 'pro' : plan,
    paidThrough: dayAfterDays(baseDay, days)
  };
  if (plan === 'free' && !installer.planStartedAt) after.planStartedAt = new Date(`${today}T00:00:00.000Z`).toISOString();
  return after;
}

function grantReferralForFirstQuote(data, referredInstallerId, now = Date.now()) {
  if (!data || !Array.isArray(data.installers) || typeof referredInstallerId !== 'string') return [];
  const referrals = Array.isArray(data.referrals) ? data.referrals : [];
  const referral = referrals.find(item => item?.referredId === referredInstallerId && !item.creditedAt);
  if (!referral || referral.referrerId === referral.referredId) return [];
  const referrer = data.installers.find(account => account.id === referral.referrerId);
  const referred = data.installers.find(account => account.id === referral.referredId);
  if (!referrer || !referred) return [];

  const nowDate = new Date(now);
  if (!Number.isFinite(nowDate.getTime())) throw new Error('Referral credit time is invalid.');
  const today = nowDate.toISOString().slice(0, 10);
  const grants = [referrer, referred].map(installer => {
    const before = {
      plan: SUPPORTED_PLANS.has(installer.plan) ? installer.plan : 'free',
      paidThrough: validIsoDay(installer.paidThrough) ? installer.paidThrough : null
    };
    const after = referralPlanCredit(installer, today);
    installer.plan = after.plan;
    installer.paidThrough = after.paidThrough;
    if (after.planStartedAt) installer.planStartedAt = after.planStartedAt;
    return { referralId: referral.id, installerId: installer.id, before, after: { plan: after.plan, paidThrough: after.paidThrough } };
  });
  referral.creditedAt = nowDate.toISOString();
  return grants;
}

function publicReferralSummary(installer, referrals = []) {
  const own = Array.isArray(referrals) ? referrals.filter(item => item?.referrerId === installer?.id) : [];
  return {
    code: typeof installer?.referralCode === 'string' ? installer.referralCode : null,
    total: own.length,
    credited: own.filter(item => !!item.creditedAt).length,
    referrals: own.map(item => ({ createdAt: item.createdAt || null, creditedAt: item.creditedAt || null }))
  };
}

module.exports = {
  REFERRAL_REWARD_DAYS,
  normalizeReferralCode,
  generateReferralCode,
  registerReferral,
  referralPlanCredit,
  grantReferralForFirstQuote,
  publicReferralSummary
};
