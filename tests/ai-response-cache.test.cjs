'use strict';

const assert = require('node:assert/strict');
const test = require('node:test');
const {
  DEFAULT_TTL_MS,
  MAX_ENTRIES_PER_INSTALLER,
  aiResponseCacheKey,
  getCachedAiResponse,
  rememberAiResponse,
  clearAiResponseCache
} = require('../server/ai-response-cache');

function makeData() {
  return { installers: [{ id: 'installer-a' }, { id: 'installer-b' }] };
}

function keyFor(installerId = 'installer-a', input = 'Two freezers and one TV') {
  return aiResponseCacheKey({
    installerId, model: 'gpt-test', purpose: 'survey-extraction', input,
    instructions: 'Extract stated facts only.', schema: { type: 'object' }, maxOutputTokens: 1200
  });
}

test('AI extraction cache keys bind tenant, model, purpose, schema, prompt, input, and output ceiling', () => {
  const base = keyFor();
  assert.match(base, /^[a-f0-9]{64}$/);
  assert.equal(keyFor(), base);
  assert.notEqual(keyFor('installer-b'), base);
  assert.notEqual(keyFor('installer-a', 'One freezer'), base);
  assert.equal(aiResponseCacheKey({ installerId: 'installer-a' }), null);
});

test('AI extraction cache returns a private copy and expires within one day', () => {
  const data = makeData(), key = keyFor(), now = Date.parse('2026-12-19T10:00:00.000Z');
  const response = { appliances: [{ name: 'Freezer', quantity: 2, watts: null }] };
  assert.equal(rememberAiResponse(data, 'installer-a', key, response, { now }), true);
  assert.equal(data.installers[0].aiResponseCache[0].expiresAt - now, DEFAULT_TTL_MS);
  assert.deepEqual(getCachedAiResponse(data, 'installer-a', key, now + 1), response);
  getCachedAiResponse(data, 'installer-a', key, now + 1).appliances[0].quantity = 100;
  assert.equal(getCachedAiResponse(data, 'installer-a', key, now + 1).appliances[0].quantity, 2);
  assert.equal(getCachedAiResponse(data, 'installer-b', key, now + 1), null);
  assert.equal(getCachedAiResponse(data, 'installer-a', key, now + DEFAULT_TTL_MS), null);
  assert.equal(data.installers[0].aiResponseCache.length, 0);
});

test('AI extraction cache replaces duplicate keys, caps records, and clears on consent revocation', () => {
  const data = makeData(), installer = data.installers[0], now = Date.now();
  for (let index = 0; index < MAX_ENTRIES_PER_INSTALLER + 3; index++) {
    assert.equal(rememberAiResponse(data, installer.id, keyFor(installer.id, `survey ${index}`), { index }, { now: now + index }), true);
  }
  assert.equal(installer.aiResponseCache.length, MAX_ENTRIES_PER_INSTALLER);
  assert.equal(getCachedAiResponse(data, installer.id, keyFor(installer.id, 'survey 0'), now + 10), null);
  const lastKey = keyFor(installer.id, `survey ${MAX_ENTRIES_PER_INSTALLER + 2}`);
  assert.equal(rememberAiResponse(data, installer.id, lastKey, { index: 'updated' }, { now: now + 10 }), true);
  assert.equal(installer.aiResponseCache.length, MAX_ENTRIES_PER_INSTALLER);
  assert.deepEqual(getCachedAiResponse(data, installer.id, lastKey, now + 10), { index: 'updated' });
  assert.equal(clearAiResponseCache(installer), true);
  assert.equal(installer.aiResponseCache, undefined);
});

test('AI extraction cache rejects malformed or oversized responses and invalid retention windows', () => {
  const data = makeData(), key = keyFor(), installer = data.installers[0], now = Date.now();
  assert.equal(rememberAiResponse(data, installer.id, key, ['not', 'an', 'object'], { now }), false);
  assert.equal(rememberAiResponse(data, installer.id, key, { value: 'x'.repeat(48 * 1024) }, { now }), false);
  assert.equal(rememberAiResponse(data, installer.id, key, { ok: true }, { now, ttlMs: DEFAULT_TTL_MS + 1 }), false);
  installer.aiResponseCache = [{ key, createdAt: now, expiresAt: now + DEFAULT_TTL_MS + 1, response: { stale: true } }];
  assert.equal(getCachedAiResponse(data, installer.id, key, now), null);
  assert.deepEqual(installer.aiResponseCache, []);
});
