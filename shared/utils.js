(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  if (root) root.SunwiseEngineeringUtils = api;
})(typeof globalThis === 'object' ? globalThis : this, function () {
  'use strict';
// utils.js — small pure helpers shared by server and client. Money is integer kobo.

// ---------- Nigerian phone numbers and WhatsApp click-to-chat ----------
function normalizeNgPhone(raw) {
  const d = String(raw ?? '').replace(/\D/g, '');
  if (d.startsWith('234') && d.length === 13) return d;
  if (d.startsWith('0') && d.length === 11) return '234' + d.slice(1);
  if (d.length === 10 && /^[789]/.test(d)) return '234' + d;
  return null; // invalid: do not guess
}

// No WhatsApp API needed: wa.me opens a chat with the text prefilled. Without a number it opens the contact picker.
function whatsappLink(phoneRaw, text) {
  const n = normalizeNgPhone(phoneRaw);
  return `https://wa.me/${n ?? ''}?text=${encodeURIComponent(text)}`;
}

// ---------- Fees and unit economics (integer kobo, round half up) ----------
const feeKobo = (amountKobo, bps) => Math.round((amountKobo * bps) / 10000);

// Split of one collected payment. providerFeeKobo comes from the provider's webhook/settlement data.
function splitPayment({ amountKobo, bps, providerFeeKobo = 0 }) {
  const sunwiseFee = feeKobo(amountKobo, bps);
  return { amountKobo, sunwiseFee, providerFeeKobo, installerNet: amountKobo - sunwiseFee - providerFeeKobo };
}

function revenuePerInstallerPerMonth({ jobsPerMonth, avgJobKobo, collectedShare, feeBps, proKoboPerMonth }) {
  const won = jobsPerMonth * avgJobKobo;
  const collected = Math.round(won * collectedShare);
  const fee = feeKobo(collected, feeBps);
  return { won, collected, fee, subscription: proKoboPerMonth, total: fee + proKoboPerMonth };
}

// ---------- Plans and project limits ----------
const ACTIVE_STATUSES = Object.freeze(['survey', 'quoted', 'accepted', 'installing']);
const PLANS = Object.freeze({
  free: { maxActiveProjects: 3, brandingOnQuotes: true },
  pro: { maxActiveProjects: Infinity, brandingOnQuotes: false },
  founding: { maxActiveProjects: Infinity, brandingOnQuotes: false }
});
function canCreateProject(plan, activeCount) {
  const p = PLANS[plan];
  if (!p) return { allowed: false, reason: 'unknown plan' };
  return activeCount < p.maxActiveProjects ? { allowed: true } : { allowed: false, reason: 'free plan limit reached' };
}

// ---------- Reminders ----------
// Dates are Africa/Lagos calendar dates as 'YYYY-MM-DD'. Offsets are days relative to due date.
const REMINDER_OFFSETS_DAYS = Object.freeze([-3, 0, 3, 7, 14]); // starting values, configurable
const dayNum = (iso) => Math.floor(Date.parse(iso + 'T00:00:00Z') / 86400000);
function nextReminderOffset({ dueDate, today, sentOffsets, balanceKobo, offsets = REMINDER_OFFSETS_DAYS }) {
  if (balanceKobo <= 0) return null;
  const since = dayNum(today) - dayNum(dueDate);
  const eligible = offsets.filter((o) => o <= since && !sentOffsets.includes(o));
  return eligible.length ? Math.max(...eligible) : null; // send only the latest missed one, never a burst
}

// ---------- Matching a transfer notice or screenshot to an invoice stage ----------
// extracted = { amountKobo, reference, senderName }
// candidate = { stageId, balanceKobo, referenceCode, customerName }
// Score weights are starting values; tune on real data. The result is a PROPOSAL; an installer confirms.
const tokens = (s) => new Set(String(s ?? '').toLowerCase().split(/[^a-z0-9]+/).filter((t) => t.length > 1));
function matchTransfer(extracted, candidates) {
  const scored = candidates.map((c) => {
    let score = 0;
    if (extracted.amountKobo === c.balanceKobo) score += 50;
    else if (extracted.amountKobo > 0 && extracted.amountKobo < c.balanceKobo) score += 25; // partial payment
    if (c.referenceCode && String(extracted.reference ?? '').toLowerCase().includes(c.referenceCode.toLowerCase())) score += 30;
    const a = tokens(extracted.senderName), b = tokens(c.customerName);
    if ([...a].some((t) => b.has(t))) score += 20;
    return { ...c, score };
  }).sort((x, y) => y.score - x.score);
  const [top, second] = scored;
  const confident = !!top && top.score >= 50 && (!second || top.score - second.score >= 20);
  return { confident, proposal: confident ? top : null, ranked: scored };
}

// Imported product names can contain installer-only notes. Keep the stored label intact.
function customerItemLabel(label) {
  const original = String(label ?? '').trim();
  const cleaned = original
    .replace(/\s*\(\s*confirm\s+(?:model\s+(?:and|&)\s+)?stock\s*\)/gi, '')
    .replace(/\s*\(?\s*\b\d{1,3}(?:\.\d+)?[ -]*(?:years?|yrs?|months?|mos?)\b\s*(?:warranty\b)?\s*\)?\s*$/i, '')
    .replace(/\s*[·|,–-]\s*$/, '')
    .trim();
  return cleaned || original;
}

  return { customerItemLabel, normalizeNgPhone, whatsappLink, feeKobo, splitPayment, revenuePerInstallerPerMonth, ACTIVE_STATUSES, PLANS, canCreateProject, REMINDER_OFFSETS_DAYS, dayNum, nextReminderOffset, tokens, matchTransfer };
});
