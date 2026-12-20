'use strict';

const assert = require('node:assert/strict');
const test = require('node:test');
const {
  parseUsdMicros, readAiSpendPolicy, costMicrosForRequest, reserveCostMicrosForRequest,
  MAX_WEB_SEARCH_CONTEXT_TOKENS, MAX_SHORT_RATE_INPUT_TOKENS,
  reserveAiSpend, settleAiSpend
} = require('../server/ai-spend-budget');

const DAY = 24 * 60 * 60 * 1000;
const rates = { inputUsdPerMillion: 2_000_000, outputUsdPerMillion: 10_000_000, webSearchUsdPerCall: 10_000 };
function policy(overrides = {}) {
  return { configured: true, dailyBudgetMicros: 1_000_000, installerDailyBudgetMicros: null, rates, ...overrides };
}

test('USD configuration is parsed as integer micros and rejects malformed values', () => {
  assert.equal(parseUsdMicros('1.250001'), 1_250_001);
  assert.equal(parseUsdMicros('0.000000', { allowZero: true }), 0);
  for (const value of ['', '-1', '1.0000001', '1e2', 'NaN', 1_000_001]) assert.equal(parseUsdMicros(value), null);
});

test('AI policy requires a valid budget and a rate entry for the exact model', () => {
  const env = {
    OPENAI_DAILY_BUDGET_USD: '5',
    OPENAI_INSTALLER_DAILY_BUDGET_USD: '2',
    OPENAI_COST_RATES_JSON: JSON.stringify({ 'model-a': { inputUsdPerMillion: '2', outputUsdPerMillion: '10', webSearchUsdPerCall: '0.01' } })
  };
  const configured = readAiSpendPolicy(env, 'model-a', { webSearchCalls: 3 });
  assert.equal(configured.configured, true);
  assert.equal(configured.dailyBudgetMicros, 5_000_000);
  assert.equal(configured.installerDailyBudgetMicros, 2_000_000);
  assert.equal(readAiSpendPolicy(env, 'model-b').configured, false);
  assert.equal(readAiSpendPolicy({ ...env, OPENAI_INSTALLER_DAILY_BUDGET_USD: '6' }, 'model-a').configured, false);
  assert.equal(readAiSpendPolicy(env, 'model-a', { webSearchCalls: 1 }).configured, true);
});

test('request cost rounds each component up to a micro-dollar', () => {
  assert.equal(costMicrosForRequest({ inputTokens: 1, outputTokens: 1, webSearchCalls: 1 }, rates), 10_012);
  assert.equal(costMicrosForRequest({ inputTokens: -1, outputTokens: 0 }, rates), null);
});

test('request reservation budgets the full web-search context and fails closed across the short-rate boundary', () => {
  assert.equal(MAX_WEB_SEARCH_CONTEXT_TOKENS, 128_000);
  assert.equal(MAX_SHORT_RATE_INPUT_TOKENS, 272_000);
  assert.equal(reserveCostMicrosForRequest({ inputTokens: 100, outputTokens: 1, webSearchCalls: 1 }, rates), 266_210);
  assert.equal(reserveCostMicrosForRequest({ inputTokens: 144_000, outputTokens: 1, webSearchCalls: 1 }, rates), 554_010);
  assert.equal(reserveCostMicrosForRequest({ inputTokens: 144_001, outputTokens: 1, webSearchCalls: 1 }, rates), null);
  assert.equal(reserveCostMicrosForRequest({ inputTokens: 272_001, outputTokens: 1 }, rates), null);
  assert.equal(reserveCostMicrosForRequest({ inputTokens: 1, outputTokens: -1 }, rates), null);
});

test('global and installer budgets reserve concurrently and block over-budget requests', () => {
  const data = {};
  const now = Date.UTC(2026, 11, 10, 12);
  assert.equal(reserveAiSpend(data, { installerId: 'a', estimateMicros: 600_000, reservationId: 'r1', policy: policy(), now }).allowed, true);
  assert.equal(reserveAiSpend(data, { installerId: 'b', estimateMicros: 500_000, reservationId: 'r2', policy: policy(), now }).reason, 'global_budget');
  const perInstaller = policy({ installerDailyBudgetMicros: 700_000 });
  assert.equal(reserveAiSpend(data, { installerId: 'a', estimateMicros: 200_000, reservationId: 'r3', policy: perInstaller, now }).reason, 'installer_budget');
  assert.equal(data.aiSpendByDay['2026-12-10'].reservedMicros, 600_000);
});

test('settling an AI call moves its reservation into usage and releases unused amount', () => {
  const data = {};
  const now = Date.UTC(2026, 11, 10, 12);
  reserveAiSpend(data, { installerId: 'a', estimateMicros: 100_000, reservationId: 'r1', policy: policy(), now });
  assert.equal(settleAiSpend(data, 'r1', 62_000, { now }), true);
  const day = data.aiSpendByDay['2026-12-10'];
  assert.equal(day.reservedMicros, 0);
  assert.equal(day.usedMicros, 62_000);
  assert.equal(day.installerTotals.a.usedMicros, 62_000);
  assert.equal(settleAiSpend(data, 'r1', 62_000, { now }), false);

  reserveAiSpend(data, { installerId: 'a', estimateMicros: 50_000, reservationId: 'r2', policy: policy(), now });
  assert.equal(settleAiSpend(data, 'r2', null, { release: true, now }), true);
  assert.equal(day.reservedMicros, 0);
  assert.equal(day.usedMicros, 62_000);
});

test('usage is separated by UTC day and stale day records are pruned', () => {
  const data = { aiSpendByDay: { '2026-12-01': { usedMicros: 1 }, 'not-a-date': { usedMicros: 2 } } };
  const first = Date.UTC(2026, 11, 10, 23, 59);
  reserveAiSpend(data, { installerId: 'a', estimateMicros: 10, reservationId: 'before-midnight', policy: policy(), now: first });
  reserveAiSpend(data, { installerId: 'a', estimateMicros: 10, reservationId: 'after-midnight', policy: policy(), now: first + 2 * 60 * 1000 });
  assert.equal(data.aiSpendByDay['2026-12-01'], undefined);
  assert.equal(data.aiSpendByDay['2026-12-10'].reservedMicros, 10);
  assert.equal(data.aiSpendByDay['2026-12-11'].reservedMicros, 10);
  assert.equal(data.aiSpendByDay['not-a-date'], undefined);
  assert.equal(DAY, 86_400_000);
});
