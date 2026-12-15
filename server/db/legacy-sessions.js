'use strict';

function isRecord(value) { return !!value && typeof value === 'object' && !Array.isArray(value); }

function buildLegacySessionRows(installerId, sessions = [], { now = Date.now() } = {}) {
  if (typeof installerId !== 'string' || !Array.isArray(sessions) || !Number.isFinite(now)) throw new Error('Legacy installer sessions are invalid.');
  const rows = [];
  for (const session of sessions) {
    if (String(session?.installerId || '').toLowerCase() !== installerId.toLowerCase()) continue;
    if (!isRecord(session) || !/^[a-f0-9]{64}$/i.test(String(session.hash || ''))
      || !Number.isSafeInteger(session.expires) || session.expires <= 0
      || !Number.isFinite(new Date(session.expires).getTime())) {
      throw new Error('Legacy installer session cannot be preserved safely.');
    }
    if (session.expires <= now) continue;
    rows.push({
      id_hash: Buffer.from(session.hash, 'hex'),
      installer_id: installerId,
      expires_at: new Date(session.expires).toISOString()
    });
  }
  return rows;
}

module.exports = { buildLegacySessionRows };
