'use strict';

const { readAiSpendPolicy } = require('./ai-spend-budget');

const MONTH_MS = 32 * 24 * 60 * 60 * 1000;
const TOKEN_SCALE = 1_000_000n;
const MAX_SEARCH_CONTEXT_TOKENS = 128_000;
const MAX_SHORT_RATE_INPUT_TOKENS = 272_000;
const PLAN_NAMES = Object.freeze(['free', 'pro', 'founding']);
const MODEL_NAME = /^[A-Za-z0-9._:-]{1,80}$/;
const MAX_AI_USAGE_LOG_ENTRIES = 20_000;

function validKoboRate(value, field, { optional = false } = {}) {
  if (optional && value === undefined) return 0;
  if (!Number.isSafeInteger(value) || value < 0 || value > 1_000_000_000_000) {
    throw new Error(`${field} must be a non-negative safe integer in kobo.`);
  }
  return value;
}

function validateAiPrices(value) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error('AI prices must be an object keyed by model name.');
  const names = Object.keys(value);
  if (!names.length || names.length > 50 || names.some(name => !MODEL_NAME.test(name) || ['__proto__', 'prototype', 'constructor'].includes(name))) throw new Error('AI prices must contain 1 to 50 valid model names.');
  const prices = {};
  for (const model of names) {
    const entry = value[model];
    const keys = ['inputKoboPerMillion', 'outputKoboPerMillion', 'webSearchKoboPerCall'];
    if (!entry || typeof entry !== 'object' || Array.isArray(entry)
      || Object.keys(entry).some(key => !keys.includes(key))
      || !Object.hasOwn(entry, 'inputKoboPerMillion') || !Object.hasOwn(entry, 'outputKoboPerMillion')) {
      throw new Error(`AI price entry for ${model} has an unsupported structure.`);
    }
    const inputKoboPerMillion = validKoboRate(entry.inputKoboPerMillion, `${model} input rate`);
    const outputKoboPerMillion = validKoboRate(entry.outputKoboPerMillion, `${model} output rate`);
    const webSearchKoboPerCall = validKoboRate(entry.webSearchKoboPerCall, `${model} web search rate`, { optional: true });
    if (!inputKoboPerMillion && !outputKoboPerMillion && !webSearchKoboPerCall) throw new Error(`AI price entry for ${model} must include a non-zero rate.`);
    prices[model] = { inputKoboPerMillion, outputKoboPerMillion, webSearchKoboPerCall };
  }
  return prices;
}

function validateAiCaps(value) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error('AI monthly caps must be an object.');
  const keys = Object.keys(value);
  if (keys.length !== PLAN_NAMES.length || PLAN_NAMES.some(plan => !Object.hasOwn(value, plan))) {
    throw new Error('AI monthly caps must set exactly free, pro, and founding plan limits.');
  }
  return Object.fromEntries(PLAN_NAMES.map(plan => [plan, validKoboRate(value[plan], `${plan} monthly cap`)]));
}

// Use the hosting policy only on an unprovisioned store. A partial or
// invalid administrator policy must never silently raise a spending cap.
function resolveMonthlyPolicy(model, rawPrices, rawCaps, env = process.env) {
  if (rawPrices == null && rawCaps == null && env.SUNWISE_AI_MONTHLY_JSON) {
    const policy = JSON.parse(env.SUNWISE_AI_MONTHLY_JSON);
    const rate = policy?.koboPerUsd;
    if (!Number.isSafeInteger(rate) || rate <= 0 || Object.keys(policy).some(key => !['koboPerUsd', 'capsKobo'].includes(key))) {
      throw new Error('Invalid monthly AI conversion settings.');
    }
    const daily = readAiSpendPolicy(env, model);
    if (!daily.configured) throw new Error('Missing daily model rates.');
    // Daily prices are represented in millionths of a dollar. Round up.
    const kobo = micros => Number((BigInt(micros) * BigInt(rate) + 999999n) / 1000000n);
    rawPrices = { [model]: {
      inputKoboPerMillion: kobo(daily.rates.inputUsdPerMillion),
      outputKoboPerMillion: kobo(daily.rates.outputUsdPerMillion),
      webSearchKoboPerCall: kobo(daily.rates.webSearchUsdPerCall)
    } };
    rawCaps = policy.capsKobo;
  }
  const prices = validateAiPrices(rawPrices), caps = validateAiCaps(rawCaps);
  if (!Object.hasOwn(prices, model)) throw new Error('Missing monthly AI price for model.');
  return { configured: true, model, price: prices[model], caps };
}

function costKoboForUsage({ inputTokens, outputTokens, webSearchCalls = 0 }, price) {
  if (!price || !Number.isSafeInteger(inputTokens) || inputTokens < 0
    || !Number.isSafeInteger(outputTokens) || outputTokens < 0
    || !Number.isSafeInteger(webSearchCalls) || webSearchCalls < 0) return null;
  const ceilDiv = (numerator, denominator) => (numerator + denominator - 1n) / denominator;
  const total = ceilDiv(BigInt(inputTokens) * BigInt(price.inputKoboPerMillion), TOKEN_SCALE)
    + ceilDiv(BigInt(outputTokens) * BigInt(price.outputKoboPerMillion), TOKEN_SCALE)
    + BigInt(webSearchCalls) * BigInt(price.webSearchKoboPerCall || 0);
  return total <= BigInt(Number.MAX_SAFE_INTEGER) ? Number(total) : null;
}

function reserveCostKoboForRequest({ inputTokens, outputTokens, webSearchCalls = 0 }, price) {
  if (!Number.isSafeInteger(inputTokens) || inputTokens < 0 || !Number.isSafeInteger(webSearchCalls) || webSearchCalls < 0) return null;
  const reservedInputTokens = inputTokens + webSearchCalls * MAX_SEARCH_CONTEXT_TOKENS;
  if (!Number.isSafeInteger(reservedInputTokens) || reservedInputTokens > MAX_SHORT_RATE_INPUT_TOKENS) return null;
  return costKoboForUsage({ inputTokens: reservedInputTokens, outputTokens, webSearchCalls }, price);
}

function monthKey(now) {
  const date = new Date(now);
  return Number.isFinite(date.getTime()) ? date.toISOString().slice(0, 7) : '';
}

function secondsUntilNextMonth(now) {
  const date = new Date(now);
  if (!Number.isFinite(date.getTime())) return 86400;
  const reset = Date.UTC(date.getUTCFullYear(), date.getUTCMonth() + 1, 1);
  return Math.max(1, Math.ceil((reset - now) / 1000));
}

function normalizeMonth(data, key) {
  data.aiUsageByMonth = data.aiUsageByMonth && typeof data.aiUsageByMonth === 'object' && !Array.isArray(data.aiUsageByMonth)
    ? data.aiUsageByMonth : {};
  const cutoff = Date.parse(`${key}-01T00:00:00.000Z`) - 12 * MONTH_MS;
  for (const storedKey of Object.keys(data.aiUsageByMonth)) {
    const time = /^\d{4}-\d{2}$/.test(storedKey) ? Date.parse(`${storedKey}-01T00:00:00.000Z`) : NaN;
    if (!Number.isFinite(time) || time < cutoff) delete data.aiUsageByMonth[storedKey];
  }
  const month = data.aiUsageByMonth[key] || (data.aiUsageByMonth[key] = { installers: {}, reservations: {} });
  month.installers = month.installers && typeof month.installers === 'object' && !Array.isArray(month.installers) ? month.installers : {};
  month.reservations = month.reservations && typeof month.reservations === 'object' && !Array.isArray(month.reservations) ? month.reservations : {};
  return month;
}

function reserveMonthlyAiSpend(data, { installerId, plan, estimateKobo, reservationId, caps, now = Date.now() }) {
  let normalizedCaps;
  try { normalizedCaps = validateAiCaps(caps); } catch { return { allowed: false, reason: 'configuration' }; }
  const key = monthKey(now);
  if (!data || typeof data !== 'object' || typeof installerId !== 'string' || !installerId
    || !PLAN_NAMES.includes(plan) || !key || !Number.isSafeInteger(estimateKobo) || estimateKobo < 0
    || typeof reservationId !== 'string' || !reservationId) return { allowed: false, reason: 'invalid_request' };
  const month = normalizeMonth(data, key);
  if (month.reservations[reservationId]) return { allowed: false, reason: 'duplicate_reservation' };
  const account = month.installers[installerId] || (month.installers[installerId] = { usedKobo: 0, reservedKobo: 0 });
  account.usedKobo = Math.max(0, Math.floor(Number(account.usedKobo) || 0));
  account.reservedKobo = Math.max(0, Math.floor(Number(account.reservedKobo) || 0));
  if (account.usedKobo + account.reservedKobo + estimateKobo > normalizedCaps[plan]) {
    return {
      allowed: false, reason: 'monthly_cap', capKobo: normalizedCaps[plan], usedKobo: account.usedKobo + account.reservedKobo,
      retryAfter: secondsUntilNextMonth(now)
    };
  }
  account.reservedKobo += estimateKobo;
  month.reservations[reservationId] = { installerId, plan, estimateKobo, month: key, createdAt: new Date(now).toISOString() };
  return { allowed: true, month: key, estimateKobo, capKobo: normalizedCaps[plan] };
}

function settleMonthlyAiSpend(data, reservationId, actualKobo, { release = false, model, inputTokens, outputTokens, now = Date.now() } = {}) {
  if (!data?.aiUsageByMonth || typeof reservationId !== 'string') return null;
  for (const [key, month] of Object.entries(data.aiUsageByMonth)) {
    const reservation = month?.reservations?.[reservationId];
    if (!reservation) continue;
    const estimate = Math.max(0, Math.floor(Number(reservation.estimateKobo) || 0));
    const actual = release ? 0 : Number.isSafeInteger(actualKobo) && actualKobo >= 0 ? actualKobo : estimate;
    const account = month.installers?.[reservation.installerId];
    if (account) {
      account.reservedKobo = Math.max(0, (Number(account.reservedKobo) || 0) - estimate);
      if (!release) account.usedKobo = Math.max(0, Number(account.usedKobo) || 0) + actual;
    }
    delete month.reservations[reservationId];
    if (release) return { released: true, month: key, installerId: reservation.installerId };

    const entry = {
      installerId: reservation.installerId,
      model: typeof model === 'string' && MODEL_NAME.test(model) ? model : 'unknown',
      inputTokens: Number.isSafeInteger(inputTokens) && inputTokens >= 0 ? inputTokens : 0,
      outputTokens: Number.isSafeInteger(outputTokens) && outputTokens >= 0 ? outputTokens : 0,
      costKobo: actual,
      estimated: !(Number.isSafeInteger(actualKobo) && actualKobo >= 0),
      createdAt: new Date(now).toISOString()
    };
    data.aiUsageLog = Array.isArray(data.aiUsageLog) ? data.aiUsageLog : [];
    data.aiUsageLog.push(entry);
    if (data.aiUsageLog.length > MAX_AI_USAGE_LOG_ENTRIES) data.aiUsageLog.splice(0, data.aiUsageLog.length - MAX_AI_USAGE_LOG_ENTRIES);
    return { ...entry, month: key };
  }
  return null;
}

module.exports = {
  resolveMonthlyPolicy,
  validateAiPrices,
  validateAiCaps,
  costKoboForUsage,
  reserveCostKoboForRequest,
  reserveMonthlyAiSpend,
  settleMonthlyAiSpend,
  monthKey,
  secondsUntilNextMonth,
  MAX_AI_USAGE_LOG_ENTRIES
};
