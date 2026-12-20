'use strict';

const DAY_MS = 24 * 60 * 60 * 1000;
const MICRO_USD_PER_USD = 1_000_000;
const TOKENS_PER_MILLION = 1_000_000;
// OpenAI's Responses web_search context window is capped at 128k tokens.
// Keep one search in a lookup request and reserve the full window before it runs.
const MAX_WEB_SEARCH_CONTEXT_TOKENS = 128_000;
// GPT-6 Luna switches to long-context prices above 272k input tokens. This
// guard uses only the configured standard short-context rates and fails closed
// if the complete preflight allowance could cross that threshold.
const MAX_SHORT_RATE_INPUT_TOKENS = 272_000;

function parseUsdMicros(value, { allowZero = false } = {}) {
  if (!(typeof value === 'string' || typeof value === 'number')) return null;
  const text = String(value).trim();
  if (!/^\d+(?:\.\d{1,6})?$/.test(text)) return null;
  const amount = Number(text);
  if (!Number.isFinite(amount) || amount > 1_000_000 || (!allowZero && amount <= 0)) return null;
  return Math.round(amount * MICRO_USD_PER_USD);
}

function parseRate(value, key) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null;
  const inputUsdPerMillion = parseUsdMicros(value.inputUsdPerMillion, { allowZero: true });
  const outputUsdPerMillion = parseUsdMicros(value.outputUsdPerMillion, { allowZero: true });
  const webSearchUsdPerCall = value.webSearchUsdPerCall === undefined
    ? 0 : parseUsdMicros(value.webSearchUsdPerCall, { allowZero: true });
  if (inputUsdPerMillion === null || outputUsdPerMillion === null || webSearchUsdPerCall === null
    || (inputUsdPerMillion === 0 && outputUsdPerMillion === 0)) return null;
  return { model: key, inputUsdPerMillion, outputUsdPerMillion, webSearchUsdPerCall };
}

function readAiSpendPolicy(env = process.env, model, { webSearchCalls = 0 } = {}) {
  const dailyBudgetMicros = parseUsdMicros(env.OPENAI_DAILY_BUDGET_USD);
  const installerDailyBudgetMicros = env.OPENAI_INSTALLER_DAILY_BUDGET_USD
    ? parseUsdMicros(env.OPENAI_INSTALLER_DAILY_BUDGET_USD) : null;
  let rates = null;
  try {
    const parsed = JSON.parse(env.OPENAI_COST_RATES_JSON || '');
    rates = parseRate(parsed?.[model], model);
  } catch {}
  const valid = dailyBudgetMicros !== null && (!env.OPENAI_INSTALLER_DAILY_BUDGET_USD || installerDailyBudgetMicros !== null)
    && rates && (!installerDailyBudgetMicros || installerDailyBudgetMicros <= dailyBudgetMicros)
    && Number.isInteger(webSearchCalls) && webSearchCalls >= 0
    && (!webSearchCalls || rates.webSearchUsdPerCall > 0);
  if (!valid) return { configured: false, error: 'AI spending protection is not configured for this model. Set OPENAI_DAILY_BUDGET_USD and a matching OPENAI_COST_RATES_JSON entry before using AI features.' };
  return { configured: true, dailyBudgetMicros, installerDailyBudgetMicros, rates };
}

function costMicrosForRequest({ inputTokens, outputTokens, webSearchCalls = 0 }, rates) {
  if (!rates || !Number.isSafeInteger(inputTokens) || inputTokens < 0
    || !Number.isSafeInteger(outputTokens) || outputTokens < 0
    || !Number.isSafeInteger(webSearchCalls) || webSearchCalls < 0) return null;
  const ceilDiv = (numerator, denominator) => (numerator + denominator - 1n) / denominator;
  const input = ceilDiv(BigInt(inputTokens) * BigInt(rates.inputUsdPerMillion), BigInt(TOKENS_PER_MILLION));
  const output = ceilDiv(BigInt(outputTokens) * BigInt(rates.outputUsdPerMillion), BigInt(TOKENS_PER_MILLION));
  const search = BigInt(webSearchCalls) * BigInt(rates.webSearchUsdPerCall);
  const total = input + output + search;
  return total <= BigInt(Number.MAX_SAFE_INTEGER) ? Number(total) : null;
}

function reserveCostMicrosForRequest({ inputTokens, outputTokens, webSearchCalls = 0 }, rates) {
  if (!Number.isSafeInteger(inputTokens) || inputTokens < 0
    || !Number.isSafeInteger(webSearchCalls) || webSearchCalls < 0) return null;
  const reservedInputTokens = inputTokens + webSearchCalls * MAX_WEB_SEARCH_CONTEXT_TOKENS;
  if (!Number.isSafeInteger(reservedInputTokens) || reservedInputTokens > MAX_SHORT_RATE_INPUT_TOKENS) return null;
  return costMicrosForRequest({ inputTokens: reservedInputTokens, outputTokens, webSearchCalls }, rates);
}

function dayKey(now) { return new Date(now).toISOString().slice(0, 10); }
function midnightAfter(now) { return Math.floor(now / DAY_MS) * DAY_MS + DAY_MS; }

function normalizeDay(data, currentDay) {
  data.aiSpendByDay = data.aiSpendByDay && typeof data.aiSpendByDay === 'object' && !Array.isArray(data.aiSpendByDay)
    ? data.aiSpendByDay : {};
  const today = Date.parse(`${currentDay}T00:00:00.000Z`);
  for (const key of Object.keys(data.aiSpendByDay)) {
    const date = /^\d{4}-\d{2}-\d{2}$/.test(key) ? Date.parse(`${key}T00:00:00.000Z`) : NaN;
    const age = today - date;
    if (!Number.isFinite(date) || age > 7 * DAY_MS || age < -DAY_MS) delete data.aiSpendByDay[key];
  }
  const day = data.aiSpendByDay[currentDay] || (data.aiSpendByDay[currentDay] = {
    usedMicros: 0, reservedMicros: 0, installerTotals: {}, reservations: {}
  });
  day.installerTotals = day.installerTotals && typeof day.installerTotals === 'object' && !Array.isArray(day.installerTotals) ? day.installerTotals : {};
  day.reservations = day.reservations && typeof day.reservations === 'object' && !Array.isArray(day.reservations) ? day.reservations : {};
  day.usedMicros = Math.max(0, Math.floor(Number(day.usedMicros) || 0));
  day.reservedMicros = Math.max(0, Math.floor(Number(day.reservedMicros) || 0));
  return day;
}

function reserveAiSpend(data, { installerId, estimateMicros, reservationId, policy, now = Date.now() }) {
  if (!data || typeof data !== 'object' || !installerId || !reservationId || !policy?.configured
    || !Number.isSafeInteger(estimateMicros) || estimateMicros < 0) return { allowed: false, reason: 'configuration' };
  const currentDay = dayKey(now), day = normalizeDay(data, currentDay);
  if (day.reservations[reservationId]) return { allowed: false, reason: 'duplicate_reservation' };
  const installer = day.installerTotals[installerId] || (day.installerTotals[installerId] = { usedMicros: 0, reservedMicros: 0 });
  installer.usedMicros = Math.max(0, Math.floor(Number(installer.usedMicros) || 0));
  installer.reservedMicros = Math.max(0, Math.floor(Number(installer.reservedMicros) || 0));
  if (day.usedMicros + day.reservedMicros + estimateMicros > policy.dailyBudgetMicros) {
    return { allowed: false, reason: 'global_budget', retryAfter: Math.max(1, Math.ceil((midnightAfter(now) - now) / 1000)) };
  }
  if (policy.installerDailyBudgetMicros !== null
    && installer.usedMicros + installer.reservedMicros + estimateMicros > policy.installerDailyBudgetMicros) {
    return { allowed: false, reason: 'installer_budget', retryAfter: Math.max(1, Math.ceil((midnightAfter(now) - now) / 1000)) };
  }
  day.reservedMicros += estimateMicros;
  installer.reservedMicros += estimateMicros;
  day.reservations[reservationId] = { installerId, estimateMicros, createdAt: new Date(now).toISOString() };
  return { allowed: true, day: currentDay, estimateMicros };
}

function settleAiSpend(data, reservationId, actualMicros, { now = Date.now(), release = false } = {}) {
  if (!data?.aiSpendByDay || typeof reservationId !== 'string') return false;
  for (const day of Object.values(data.aiSpendByDay)) {
    const reservation = day?.reservations?.[reservationId];
    if (!reservation) continue;
    const reserved = Math.max(0, Math.floor(Number(reservation.estimateMicros) || 0));
    const actual = release ? 0 : Number.isSafeInteger(actualMicros) && actualMicros >= 0 ? actualMicros : reserved;
    const installer = day.installerTotals?.[reservation.installerId];
    day.reservedMicros = Math.max(0, (Number(day.reservedMicros) || 0) - reserved);
    if (installer) installer.reservedMicros = Math.max(0, (Number(installer.reservedMicros) || 0) - reserved);
    if (!release) {
      day.usedMicros = Math.max(0, Number(day.usedMicros) || 0) + actual;
      if (installer) installer.usedMicros = Math.max(0, Number(installer.usedMicros) || 0) + actual;
    }
    delete day.reservations[reservationId];
    normalizeDay(data, dayKey(now));
    return true;
  }
  return false;
}

module.exports = {
  parseUsdMicros, readAiSpendPolicy, costMicrosForRequest, reserveCostMicrosForRequest,
  MAX_WEB_SEARCH_CONTEXT_TOKENS, MAX_SHORT_RATE_INPUT_TOKENS,
  reserveAiSpend, settleAiSpend
};
