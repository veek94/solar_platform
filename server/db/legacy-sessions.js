'use strict';

function isRecord(value) { return !!value && typeof value === 'object' && !Array.isArray(value); }

function buildLegacySessionRows(installerId, sessions = []) {
  if (typeof installerId !== 'string' || !Array.isArray(sessions)) throw new Error('Legacy installer sessions are invalid.');
  return sessions.filter(session => String(session?.installerId || '').toLowerCase() === installerId.toLowerCase()).map(session => {
    if (!isRecord(session) || !/^[a-f0-9]{64}$/i.test(String(session.hash || ''))
      || !Number.isSafeInteger(session.expires) || session.expires <= 0
      || !Number.isFinite(new Date(session.expires).getTime())) {
      throw new Error('Legacy installer session cannot be preserved safely.');
    }
    return {
      id_hash: Buffer.from(session.hash, 'hex'),
      installer_id: installerId,
      expires_at: new Date(session.expires).toISOString()
    };
  });
}

module.exports = { buildLegacySessionRows };
