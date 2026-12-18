'use strict';

const assert = require('node:assert/strict');
const test = require('node:test');
const {
  automaticDraftPhone, setAutomaticDraftPreference, enqueueAutomaticDraft,
  cancelAutomaticDrafts, createWhatsAppAutoDraftWorker
} = require('../server/whatsapp-auto-drafts');

const CONSENT = '2026-12-v1';
const PHONE = '+2348031234567';
const normalizePhone = value => typeof value === 'string' && /^\+?[1-9]\d{7,14}$/.test(value.trim())
  ? (value.trim().startsWith('+') ? value.trim() : `+${value.trim()}`) : '';

function installer() {
  return {
    id: 'installer-1',
    businessProfile: { phone: PHONE },
    contactVerification: { phone: { number: PHONE, verifiedAt: '2026-12-01T00:00:00.000Z' } },
    whatsappAiConsent: { version: CONSENT, acceptedAt: '2026-12-01T00:00:00.000Z', revokedAt: null },
    whatsappInbox: []
  };
}

test('automatic WhatsApp survey draft requires separate opt-in, accepted AI consent, and the verified sender', () => {
  const account = installer();
  assert.equal(automaticDraftPhone(account, CONSENT, normalizePhone), '');
  assert.equal(setAutomaticDraftPreference(account, true, PHONE, CONSENT, Date.now()), true);
  assert.equal(automaticDraftPhone(account, CONSENT, normalizePhone), PHONE);

  const receivedAt = new Date().toISOString();
  const eligible = { id: 'wamid.auto-draft-01', receivedAt, message: 'Two freezers' };
  assert.equal(enqueueAutomaticDraft(account, eligible, PHONE, CONSENT, normalizePhone), true);
  assert.equal(eligible.autoSurveyDraft.status, 'queued');

  const wrongSender = { id: 'wamid.auto-draft-02', receivedAt, message: 'Two freezers' };
  assert.equal(enqueueAutomaticDraft(account, wrongSender, '+2348010000000', CONSENT, normalizePhone), false);
  const expired = { id: 'wamid.auto-draft-03', receivedAt: new Date(Date.now() - 25 * 60 * 60 * 1000).toISOString(), message: 'Two freezers' };
  assert.equal(enqueueAutomaticDraft(account, expired, PHONE, CONSENT, normalizePhone), false);

  account.whatsappAiConsent.revokedAt = new Date().toISOString();
  assert.equal(automaticDraftPhone(account, CONSENT, normalizePhone), '');
  assert.equal(enqueueAutomaticDraft(account, { id: 'wamid.auto-draft-04', receivedAt, message: 'Two freezers' }, PHONE, CONSENT, normalizePhone), false);
});

test('worker saves a review-only draft, returns one app link, and never retries an ambiguous send', async () => {
  let now = Date.now();
  const account = installer();
  setAutomaticDraftPreference(account, true, PHONE, CONSENT, now);
  const item = { id: 'wamid.auto-draft-05', message: 'One freezer, 300 watts', receivedAt: new Date(now).toISOString(), status: 'new' };
  account.whatsappInbox.push(item);
  enqueueAutomaticDraft(account, item, PHONE, CONSENT, normalizePhone, now);
  const store = { installers: [account] };
  const replies = [];
  const worker = createWhatsAppAutoDraftWorker({
    readStore: async () => structuredClone(store),
    updateStore: async update => update(store),
    consentVersion: CONSENT, normalizePhone, clock: () => now,
    extractDraft: async job => ({ draft: { customerName: null, customerPhone: null, projectName: null, address: null, city: null, state: null, appliances: [{ name: job.message, qty: 1 }] }, missing: ['Freezer wattage'] }),
    sendReply: async job => { replies.push(job); throw new Error('network outcome uncertain'); }
  });

  assert.equal(await worker.processOne(), true);
  assert.equal(store.installers[0].whatsappInbox[0].surveyDraft.autoPrepared, true);
  assert.equal(store.installers[0].whatsappInbox[0].autoSurveyDraft.status, 'complete');
  assert.equal(store.installers[0].whatsappInbox[0].autoSurveyDraft.replyStatus, 'unknown');
  assert.equal(replies.length, 1);
  assert.equal(await worker.processOne(), false);
  assert.equal(replies.length, 1, 'ambiguous delivery is not retried, preventing a duplicate reply');
  await worker.stop();
});

test('revocation cancels pending automatic drafts and clears the separate auto-draft preference', () => {
  const account = installer();
  setAutomaticDraftPreference(account, true, PHONE, CONSENT);
  account.whatsappInbox.push({ id: 'wamid.auto-draft-06', autoSurveyDraft: { status: 'queued', replyStatus: 'not_sent' } });
  cancelAutomaticDrafts(account);
  assert.equal(automaticDraftPhone(account, CONSENT, normalizePhone), '');
  assert.equal(account.whatsappInbox[0].autoSurveyDraft.status, 'cancelled');
});
