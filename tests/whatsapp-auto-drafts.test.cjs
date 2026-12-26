'use strict';

const assert = require('node:assert/strict');
const test = require('node:test');
const {
  automaticDraftPhone, setAutomaticDraftPreference, enqueueAutomaticDraft,
  cancelAutomaticDrafts, createWhatsAppAutoDraftWorker
} = require('../server/whatsapp-auto-drafts');

const CONSENT = '2026-12-v2';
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
    extractDraft: async job => ({
      draft: { customerName: null, customerPhone: null, projectName: null, address: null, city: null, state: null, appliances: [{ name: job.message, qty: 1, watts: 300 }] },
      missing: [], wattageDefaults: [{ applianceIndex: 0, applianceName: 'Freezer', watts: 300, sourceProjectName: 'Prior survey', sourceProjectCreatedAt: null }]
    }),
    sendReply: async job => { replies.push(job); throw new Error('network outcome uncertain'); }
  });

  assert.equal(await worker.processOne(), true);
  assert.equal(store.installers[0].whatsappInbox[0].surveyDraft.autoPrepared, true);
  assert.equal(store.installers[0].whatsappInbox[0].surveyDraft.wattageDefaults[0].sourceProjectName, 'Prior survey');
  assert.equal(store.installers[0].whatsappInbox[0].autoSurveyDraft.status, 'complete');
  assert.equal(store.installers[0].whatsappInbox[0].autoSurveyDraft.replyStatus, 'unknown');
  assert.equal(replies.length, 1);
  assert.equal(replies[0].wattageDefaults[0].watts, 300, 'review provenance is available to the automatic reply');
  assert.equal(await worker.processOne(), false);
  assert.equal(replies.length, 1, 'ambiguous delivery is not retried, preventing a duplicate reply');
  await worker.stop();
});

test('worker sends recovery instructions after terminal extraction failure within the WhatsApp reply window', async () => {
  const now = Date.now();
  const account = installer();
  setAutomaticDraftPreference(account, true, PHONE, CONSENT, now);
  const item = { id: 'wamid.auto-draft-failed-01', message: 'Two freezers', receivedAt: new Date(now).toISOString(), status: 'new' };
  account.whatsappInbox.push(item);
  enqueueAutomaticDraft(account, item, PHONE, CONSENT, normalizePhone, now);
  const store = { installers: [account] };
  const failureReplies = [];
  const worker = createWhatsAppAutoDraftWorker({
    readStore: async () => structuredClone(store),
    updateStore: async update => update(store),
    consentVersion: CONSENT, normalizePhone, clock: () => now,
    extractDraft: async () => { throw Object.assign(new Error('provider rejected request'), { providerStatus: 401 }); },
    sendReply: async () => assert.fail('a failed extraction must not send a review link'),
    sendFailureReply: async details => { failureReplies.push(details); return { messageId: 'wamid.failure-reply-01' }; }
  });

  assert.equal(await worker.processOne(), true);
  assert.equal(item.autoSurveyDraft.status, 'failed');
  assert.deepEqual(failureReplies, [{ installerId: 'installer-1', phone: PHONE, messageId: item.id }]);
  assert.equal(await worker.processOne(), false, 'terminal failures do not send duplicate recovery replies');
  await worker.stop();
});

test('worker does not send failure instructions while a retryable extraction is queued', async () => {
  const now = Date.now();
  const account = installer();
  setAutomaticDraftPreference(account, true, PHONE, CONSENT, now);
  const item = { id: 'wamid.auto-draft-failed-02', message: 'One freezer', receivedAt: new Date(now).toISOString(), status: 'new' };
  account.whatsappInbox.push(item);
  enqueueAutomaticDraft(account, item, PHONE, CONSENT, normalizePhone, now);
  const store = { installers: [account] };
  const failureReplies = [];
  const worker = createWhatsAppAutoDraftWorker({
    readStore: async () => structuredClone(store),
    updateStore: async update => update(store),
    consentVersion: CONSENT, normalizePhone, clock: () => now,
    extractDraft: async () => { throw Object.assign(new TypeError('temporary network failure'), { providerStatus: 503 }); },
    sendReply: async () => assert.fail('a failed extraction must not send a review link'),
    sendFailureReply: async details => { failureReplies.push(details); }
  });

  assert.equal(await worker.processOne(), true);
  assert.equal(item.autoSurveyDraft.status, 'queued');
  assert.equal(failureReplies.length, 0, 'transient provider failures remain queued for retry');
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

test('guided rate limits and long queued retries preserve the survey and ask for the missing duration once', async () => {
  const {readGuidedLoads} = require('../server/whatsapp-survey');
  const {createQuoteConversation,quotationText,handleQuoteReply} = require('../server/whatsapp-quote');
  for (const pending of [false,true]) {
    const now = Date.now(), account = installer();
    setAutomaticDraftPreference(account,true,PHONE,CONSENT,now);
    const item = {id:'request',receivedAt:new Date(now).toISOString(),message:'Private customer details'};
    account.whatsappInbox.push({id:'a',message:'2 fans 65 W, 8 hours'},{id:'b',message:'2 fans'},{id:'c',message:'Lagos'},item);
    account.whatsappAiConsent.quoteRequestId=item.id;
    enqueueAutomaticDraft(account,item,PHONE,CONSENT,normalizePhone,now);
    Object.assign(item.autoSurveyDraft,{quoteIntake:true,sourceMessageIds:['a','b','c'],backupAnswerId:'b',locationAnswerId:'c',
      customerDetails:{customerName:'Test'},...(pending?{attempts:1,nextAt:now+3600000}:{})});
    const store={installers:[account]};
    let calls=0, replies=0;
    const worker=createWhatsAppAutoDraftWorker({
      readStore:async()=>store,updateStore:async fn=>fn(store),consentVersion:CONSENT,normalizePhone,clock:()=>now,
      extractDraft:async()=>{calls++;throw Object.assign(new Error('limited'),{providerStatus:429,providerCode:'rate_limit_exceeded',providerRetryAfter:86400});},
      localDraft:job=>({draft:readGuidedLoads(job,'LAGOS'),missing:[]}),
      sendReply:async({draft})=>{
        replies++;
        assert.equal(draft.customerName,'Test');
        const q=createQuoteConversation(draft,null,[],now);
        assert.match(quotationText(q,account),/backup hours/);
        assert.equal(handleQuoteReply(q,account,'8hrs').rebuild,true);
        assert.deepEqual(q.draft.appliances,[{name:'fans',qty:2,watts:65,hoursPerDay:8,backupHours:8}]);
        return {messageId:'reply'};
      }
    });
    await worker.kick();
    await worker.kick();
    assert.equal(item.autoSurveyDraft.replyStatus,'accepted');
    assert.equal(replies,1);
    assert.equal(calls,pending?0:1);
  }
});
