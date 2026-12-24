'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const {
  validateAiPrices, validateAiCaps, resolveMonthlyPolicy, costKoboForUsage,
  reserveCostKoboForRequest, reserveMonthlyAiSpend, settleMonthlyAiSpend, monthKey
} = require('../server/ai-monthly-budget');

const prices = { 'model-a': { inputKoboPerMillion: 1_000_000, outputKoboPerMillion: 2_000_000, webSearchKoboPerCall: 500 } };
const caps = { free: 1000, pro: 10_000, founding: 10_000 };

test('host monthly policy uses the exact daily model, rounds up and preserves admin overrides', () => {
  const env = {
    OPENAI_DAILY_BUDGET_USD: '1',
    OPENAI_COST_RATES_JSON: JSON.stringify({ 'model-a': {
      inputUsdPerMillion: '0.100001', outputUsdPerMillion: '0.50', webSearchUsdPerCall: '0.01'
    } }),
    SUNWISE_AI_MONTHLY_JSON: JSON.stringify({ koboPerUsd: 150000, capsKobo: caps })
  };
  const policy = resolveMonthlyPolicy('model-a', null, null, env);
  assert.deepEqual(policy.price, { inputKoboPerMillion: 15001, outputKoboPerMillion: 75000, webSearchKoboPerCall: 1500 });
  assert.deepEqual(policy.caps, caps);
  assert.throws(() => resolveMonthlyPolicy('unknown', null, null, env));
  assert.throws(() => resolveMonthlyPolicy('model-a', null, caps, env));
  assert.throws(() => resolveMonthlyPolicy('model-a', prices, null, env));
  assert.throws(() => resolveMonthlyPolicy('model-a', {}, caps, env));
  const zeroCaps = { ...caps, free: 0 };
  const stored = resolveMonthlyPolicy('model-a', prices, zeroCaps, env);
  assert.deepEqual(stored.price, prices['model-a']);
  assert.equal(stored.caps.free, 0);
  for (const invalid of ['', 'malformed', '{}', '{"koboPerUsd":0}', '{"koboPerUsd":150000,"capsKobo":{"free":1000}}']) {
    assert.throws(() => resolveMonthlyPolicy('model-a', null, null, { ...env, SUNWISE_AI_MONTHLY_JSON: invalid }));
  }
});

test('AI monthly price and plan cap configuration is exact and validated', () => {
  assert.deepEqual(validateAiPrices(prices), prices);
  assert.deepEqual(validateAiCaps(caps), caps);
  assert.throws(() => validateAiPrices({ 'model-a': { inputKoboPerMillion: -1, outputKoboPerMillion: 1 } }), /non-negative/);
  assert.throws(() => validateAiPrices({ 'model-a': { inputKoboPerMillion: 0, outputKoboPerMillion: 0 } }), /non-zero/);
  assert.throws(() => validateAiCaps({ free: 1000, pro: 10_000 }), /exactly/);
  assert.throws(() => validateAiCaps({ free: 1000, pro: 10_000, founding: 10_000, other: 50 }), /exactly/);
});

test('AI cost in kobo rounds each token category upward and includes web search calls', () => {
  assert.equal(costKoboForUsage({ inputTokens: 1, outputTokens: 1, webSearchCalls: 2 }, prices['model-a']), 1003);
  assert.equal(reserveCostKoboForRequest({ inputTokens: 1, outputTokens: 1, webSearchCalls: 1 }, prices['model-a']), 128503);
  assert.equal(reserveCostKoboForRequest({ inputTokens: 1, outputTokens: 1, webSearchCalls: 3 }, prices['model-a']), null);
  assert.equal(costKoboForUsage({ inputTokens: -1, outputTokens: 1 }, prices['model-a']), null);
  assert.equal(costKoboForUsage({ inputTokens: Number.MAX_SAFE_INTEGER, outputTokens: 1 }, prices['model-a']), null);
  assert.equal(monthKey(Date.parse('2026-12-20T12:00:00Z')), '2026-12');
});

test('monthly reservations enforce the active plan cap across concurrent calls and settle usage once', () => {
  const data = {};
  const now = Date.parse('2026-12-20T12:00:00Z');
  assert.equal(reserveMonthlyAiSpend(data, { installerId: 'installer-a', plan: 'free', estimateKobo: 600, reservationId: 'r1', caps, now }).allowed, true);
  assert.equal(reserveMonthlyAiSpend(data, { installerId: 'installer-a', plan: 'free', estimateKobo: 500, reservationId: 'r2', caps, now }).reason, 'monthly_cap');
  assert.equal(reserveMonthlyAiSpend(data, { installerId: 'installer-a', plan: 'free', estimateKobo: 100, reservationId: 'r1', caps, now }).reason, 'duplicate_reservation');
  const settled = settleMonthlyAiSpend(data, 'r1', 400, { model: 'model-a', inputTokens: 200, outputTokens: 100, now });
  assert.equal(settled.costKobo, 400);
  assert.deepEqual(data.aiUsageByMonth['2026-12'].installers['installer-a'], { usedKobo: 400, reservedKobo: 0 });
  assert.equal(data.aiUsageLog.length, 1);
  assert.equal(settleMonthlyAiSpend(data, 'r1', 400, { model: 'model-a', now }), null);
});

test('release frees a reservation and an unreported provider cost conservatively charges its estimate', () => {
  const data = {};
  const now = Date.parse('2026-12-20T12:00:00Z');
  reserveMonthlyAiSpend(data, { installerId: 'installer-a', plan: 'pro', estimateKobo: 700, reservationId: 'released', caps, now });
  assert.equal(settleMonthlyAiSpend(data, 'released', null, { release: true, now }).released, true);
  reserveMonthlyAiSpend(data, { installerId: 'installer-a', plan: 'pro', estimateKobo: 700, reservationId: 'unknown', caps, now });
  assert.equal(settleMonthlyAiSpend(data, 'unknown', null, { model: 'model-a', now }).costKobo, 700);
  assert.equal(data.aiUsageByMonth['2026-12'].installers['installer-a'].usedKobo, 700);
});

test('monthly ledgers use the stored reservation month after a calendar rollover', () => {
  const data = {};
  const beforeRollover = Date.parse('2026-12-31T23:59:00Z');
  reserveMonthlyAiSpend(data, { installerId: 'installer-a', plan: 'pro', estimateKobo: 900, reservationId: 'r1', caps, now: beforeRollover });
  const settled = settleMonthlyAiSpend(data, 'r1', 500, { model: 'model-a', now: beforeRollover + 120_000 });
  assert.equal(settled.month, '2026-12');
  assert.equal(data.aiUsageByMonth['2026-12'].installers['installer-a'].usedKobo, 500);
});
