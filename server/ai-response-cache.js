'use strict';

const { createHash } = require('node:crypto');

const CACHE_VERSION = 1;
const DEFAULT_TTL_MS = 24 * 60 * 60 * 1000;
const MAX_TTL_MS = DEFAULT_TTL_MS;
const MAX_ENTRIES_PER_INSTALLER = 20;
const MAX_RESPONSE_BYTES = 48 * 1024;
const KEY_PATTERN = /^[a-f0-9]{64}$/;

function cloneJson(value) {
  return JSON.parse(JSON.stringify(value));
}

function aiResponseCacheKey({ installerId, model, purpose, input, instructions, schema, maxOutputTokens } = {}) {
  if (typeof installerId !== 'string' || !installerId || typeof model !== 'string' || !model
    || typeof purpose !== 'string' || !purpose || typeof instructions !== 'string' || !instructions
    || !Number.isSafeInteger(maxOutputTokens) || maxOutputTokens < 1 || maxOutputTokens > 100_000) return null;
  try {
    const requestIdentity = JSON.stringify({
      version: CACHE_VERSION, installerId, model, purpose, input, instructions, schema, maxOutputTokens
    });
    return createHash('sha256').update(requestIdentity, 'utf8').digest('hex');
  } catch {
    return null;
  }
}

function cacheInstaller(data, installerId) {
  if (!data || !Array.isArray(data.installers) || typeof installerId !== 'string') return null;
  return data.installers.find(item => item && item.id === installerId) || null;
}

function validRecord(record, now) {
  return record && typeof record === 'object' && KEY_PATTERN.test(record.key || '')
    && Number.isSafeInteger(record.createdAt) && record.createdAt <= now + 60_000
    && Number.isSafeInteger(record.expiresAt) && record.expiresAt > now
    && record.expiresAt > record.createdAt && record.expiresAt - record.createdAt <= MAX_TTL_MS
    && record.response && typeof record.response === 'object' && !Array.isArray(record.response);
}

function getCachedAiResponse(data, installerId, key, now = Date.now()) {
  if (!KEY_PATTERN.test(key || '') || !Number.isSafeInteger(now)) return null;
  const installer = cacheInstaller(data, installerId);
  if (!installer || !Array.isArray(installer.aiResponseCache)) return null;
  installer.aiResponseCache = installer.aiResponseCache.filter(record => validRecord(record, now)).slice(-MAX_ENTRIES_PER_INSTALLER);
  const record = installer.aiResponseCache.find(item => item.key === key);
  if (!record) return null;
  try {
    const encoded = JSON.stringify(record.response);
    if (Buffer.byteLength(encoded, 'utf8') > MAX_RESPONSE_BYTES) return null;
    return JSON.parse(encoded);
  } catch {
    return null;
  }
}

function rememberAiResponse(data, installerId, key, response, { now = Date.now(), ttlMs = DEFAULT_TTL_MS } = {}) {
  if (!KEY_PATTERN.test(key || '') || !Number.isSafeInteger(now)
    || !Number.isSafeInteger(ttlMs) || ttlMs < 1 || ttlMs > MAX_TTL_MS
    || !response || typeof response !== 'object' || Array.isArray(response)) return false;
  let encoded;
  try { encoded = JSON.stringify(response); } catch { return false; }
  if (Buffer.byteLength(encoded, 'utf8') > MAX_RESPONSE_BYTES) return false;
  const installer = cacheInstaller(data, installerId);
  if (!installer) return false;
  const existing = Array.isArray(installer.aiResponseCache) ? installer.aiResponseCache : [];
  installer.aiResponseCache = [
    ...existing.filter(record => validRecord(record, now) && record.key !== key),
    { key, createdAt: now, expiresAt: now + ttlMs, response: JSON.parse(encoded) }
  ].slice(-MAX_ENTRIES_PER_INSTALLER);
  return true;
}

function clearAiResponseCache(installer) {
  if (!installer || typeof installer !== 'object') return false;
  delete installer.aiResponseCache;
  return true;
}

module.exports = {
  DEFAULT_TTL_MS,
  MAX_ENTRIES_PER_INSTALLER,
  aiResponseCacheKey,
  getCachedAiResponse,
  rememberAiResponse,
  clearAiResponseCache
};
