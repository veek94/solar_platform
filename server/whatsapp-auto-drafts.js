'use strict';

const { randomUUID } = require('node:crypto');
const { findVerifiedInstallerByWhatsAppPhone } = require('./whatsapp-cloud');

const MAX_ATTEMPTS = 3;
const LEASE_MS = 90_000;
const REPLY_WINDOW_MS = 24 * 60 * 60 * 1000;
const ACTIVE_STATES = new Set(['queued', 'extracting', 'replying']);
const PUBLIC_STATES = new Set(['queued', 'extracting', 'replying', 'complete', 'failed', 'cancelled', 'expired']);

function consentActive(installer, consentVersion) {
  const consent = installer?.whatsappAiConsent || {};
  return consent.version === consentVersion && !!consent.acceptedAt && !consent.revokedAt;
}

function verifiedPhone(installer, normalizePhone) {
  const profilePhone = normalizePhone(installer?.businessProfile?.phone);
  const verified = installer?.contactVerification?.phone || {};
  const verifiedValue = normalizePhone(verified.number);
  return profilePhone && profilePhone === verifiedValue && typeof verified.verifiedAt === 'string'
    && Number.isFinite(Date.parse(verified.verifiedAt)) ? profilePhone : '';
}

function automaticDraftPhone(installer, consentVersion, normalizePhone) {
  if (!consentActive(installer, consentVersion)) return '';
  const phone = verifiedPhone(installer, normalizePhone);
  const preference = installer?.whatsappAiConsent?.autoDraft || {};
  return phone && normalizePhone(preference.phone) === phone && typeof preference.enabledAt === 'string'
    && Number.isFinite(Date.parse(preference.enabledAt)) ? phone : '';
}

function setAutomaticDraftPreference(installer, enabled, phone, consentVersion, now = Date.now()) {
  if (!consentActive(installer, consentVersion)) return false;
  const consent = installer.whatsappAiConsent;
  if (enabled) {
    consent.autoDraft = { enabledAt: new Date(now).toISOString(), phone };
  } else {
    cancelAutomaticDrafts(installer);
  }
  return true;
}

function enqueueAutomaticDraft(installer, item, senderPhone, consentVersion, normalizePhone, now = Date.now()) {
  const phone = automaticDraftPhone(installer, consentVersion, normalizePhone);
  const receivedAt = Date.parse(item?.receivedAt || '');
  if (!phone || normalizePhone(senderPhone) !== phone || !Number.isFinite(receivedAt)
    || receivedAt > now + 60_000 || now >= receivedAt + REPLY_WINDOW_MS) return false;
  item.autoSurveyDraft = {
    status: 'queued', attempts: 0, queuedAt: new Date(now).toISOString(), nextAt: now,
    replyStatus: 'not_sent'
  };
  return true;
}

function cancelAutomaticDrafts(installer) {
  delete installer.whatsappAiConsent?.autoDraft;
  delete installer.whatsappAiConsent?.surveyIntake;
  delete installer.whatsappAiConsent?.quotation;
  delete installer.whatsappAiConsent?.quoteRequestId;
  for (const item of installer.whatsappInbox || []) {
    const job = item.autoSurveyDraft;
    if (job && ACTIVE_STATES.has(job.status)) {
      job.status = 'cancelled';
      job.replyStatus = 'not_sent';
      delete job.leaseId;
      delete job.leaseUntil;
    }
  }
}

function publicAutomaticDraftState(job) {
  if (!job || !PUBLIC_STATES.has(job.status)) return null;
  return {
    status: job.status,
    ...(job.status === 'queued' && job.attempts > 0 && job.nextAt > Date.now() ? { retryScheduled: true } : {}),
    replyStatus: ['not_sent', 'accepted', 'sent', 'delivered', 'read', 'failed', 'unknown'].includes(job.replyStatus) ? job.replyStatus : 'not_sent'
  };
}

function retryable(error) {
  return error?.name === 'AbortError' || error?.name === 'TimeoutError' || error?.name === 'TypeError'
    || error?.providerStatus === 429 || error?.providerStatus >= 500;
}

function createWhatsAppAutoDraftWorker({
  readStore, updateStore, consentVersion, normalizePhone, extractDraft, localDraft, sendReply, sendFailureReply,
  onError = () => {}, clock = Date.now
}) {
  if (typeof readStore !== 'function' || typeof updateStore !== 'function' || typeof normalizePhone !== 'function'
    || typeof extractDraft !== 'function' || typeof sendReply !== 'function') throw new Error('WhatsApp auto-draft worker dependencies are invalid.');
  let timer = null;
  let working = null;
  let stopped = false;
  let providerBackoffUntil = 0;

  async function claimNext() {
    const now = clock();
    return updateStore(data => {
      for (const installer of data.installers || []) {
        const inbox = installer.whatsappInbox || [];
        if (!inbox.some(item => ACTIVE_STATES.has(item.autoSurveyDraft?.status))) continue;
        const phone = automaticDraftPhone(installer, consentVersion, normalizePhone);
        const owner = findVerifiedInstallerByWhatsAppPhone(data.installers, phone);
        for (const item of inbox) {
          const job = item.autoSurveyDraft;
          if (!job || !ACTIVE_STATES.has(job.status)) continue;
          if (owner?.id !== installer.id || (job.quoteIntake && job.status !== 'replying'
            && installer.whatsappAiConsent?.quoteRequestId !== item.id)) {
            job.status = 'cancelled';
            job.replyStatus = 'not_sent';
            delete job.leaseId;
            delete job.leaseUntil;
            continue;
          }
          const receivedAt = Date.parse(item.receivedAt || '');
          if (!Number.isFinite(receivedAt) || now >= receivedAt + REPLY_WINDOW_MS) {
            job.status = 'expired';
            job.replyStatus = 'not_sent';
            delete job.leaseId;
            delete job.leaseUntil;
            continue;
          }
          if (job.status === 'replying') {
            if (Number(job.leaseUntil) <= now) {
              job.status = 'complete';
              job.replyStatus = 'unknown';
              delete job.leaseId;
              delete job.leaseUntil;
            }
            continue;
          }
          const guided = Boolean(localDraft && job.quoteIntake && !job.quoteCorrection);
          if (now < providerBackoffUntil && !guided) continue;
          // Recover guided jobs waiting on long retries from earlier deployments.
          const localOnly = guided && (job.localOnly || now < providerBackoffUntil || (job.attempts > 0 && job.nextAt - now > 60000));
          const due = job.status === 'queued' && (Number(job.nextAt) <= now || localOnly);
          const expiredLease = job.status === 'extracting' && Number(job.leaseUntil) <= now;
          if (!due && !expiredLease) continue;
          if (Number(job.attempts) >= MAX_ATTEMPTS) {
            job.status = 'failed';
            continue;
          }
          job.status = 'extracting';
          job.attempts = (Number(job.attempts) || 0) + 1;
          job.leaseId = randomUUID();
          job.leaseUntil = now + LEASE_MS;
          const sourceMessageIds = Array.isArray(job.sourceMessageIds)
            ? [...new Set(job.sourceMessageIds.filter(id => typeof id === 'string' && id.length > 0))].slice(0, 10)
            : [item.id];
          const sourceItems = sourceMessageIds.map(id => (installer.whatsappInbox || []).find(entry => entry.id === id)).filter(Boolean);
          return {
            installerId: installer.id, messageId: item.id, message: item.message,
            receivedAt: item.receivedAt, phone, attempt: job.attempts, leaseId: job.leaseId,
            localOnly, backupAnswerId:job.backupAnswerId, locationAnswerId:job.locationAnswerId,
            sourceMessageIds, customerDetails: job.customerDetails || null,
            quoteIntake: job.quoteIntake === true, quoteCorrection: job.quoteCorrection || null,
            previousQuoteRef: job.previousQuoteRef || null, quoteInstallation: job.quoteInstallation,
            pendingQuestion: job.pendingQuestion || null,
            backupAnswer: sourceItems.find(entry => entry.id === job.backupAnswerId)?.message,
            locationAnswer: sourceItems.find(entry => entry.id === job.locationAnswerId)?.message,
            messages: sourceItems.map(entry => ({ id: entry.id, receivedAt: entry.receivedAt, message: entry.message }))
          };
        }
      }
      return null;
    });
  }

  async function updateClaim(job, update) {
    return updateStore(data => {
      const installer = (data.installers || []).find(account => account.id === job.installerId);
      const item = installer?.whatsappInbox?.find(entry => entry.id === job.messageId);
      const state = item?.autoSurveyDraft;
      if (!item || !state || state.leaseId !== job.leaseId) return null;
      const phone = automaticDraftPhone(installer, consentVersion, normalizePhone);
      if (phone !== job.phone || findVerifiedInstallerByWhatsAppPhone(data.installers, phone)?.id !== installer.id) return null;
      return update(installer, item, state);
    });
  }

  async function processOne() {
    if (!localDraft && clock() < providerBackoffUntil) return false;
    const job = await claimNext();
    if (!job) return false;
    let extracted;
    try {
      if (!job.localOnly) {
        try { extracted = await extractDraft(job); }
        catch (error) {
          if (error?.providerStatus !== 429 || !localDraft || !job.quoteIntake || job.quoteCorrection) throw error;
          if (error.providerCode === 'rate_limit_exceeded') {
            const seconds = Math.min(86400, Math.max(60, Number(error.providerRetryAfter) || 60));
            providerBackoffUntil = Math.max(providerBackoffUntil, clock() + seconds * 1000);
          }
          onError({ phase: 'local-fallback', error: error.name || 'Error', cause: error });
        }
      }
      if (!extracted) {
        extracted = await localDraft(job);
        if (!extracted) throw Object.assign(new Error('Local survey needs review.'), {localReview:true});
      }
    } catch (error) {
      const retry = retryable(error) && job.attempt < MAX_ATTEMPTS;
      const retryAfterSeconds = Number(error?.providerRetryAfter);
      const rateLimitDelay = Math.min(24 * 60 * 60 * 1000,
        Math.max(60_000, Number.isFinite(retryAfterSeconds) && retryAfterSeconds > 0 ? retryAfterSeconds * 1000 : 0)
          * (2 ** Math.max(0, job.attempt - 1)));
      const retryDelay = error?.providerStatus === 429 ? rateLimitDelay : (15_000 * job.attempt);
      if (error?.providerStatus === 429) providerBackoffUntil = Math.max(providerBackoffUntil, clock() + retryDelay);
      try {
        await updateClaim(job, (_installer, _item, state) => {
          delete state.leaseId;
          delete state.leaseUntil;
          if (retry) {
            state.status = 'queued';
            state.nextAt = clock() + retryDelay;
          } else {
            state.status = 'failed';
          }
        });
      } catch (saveError) { onError({ phase: 'save-extraction-failure', error: saveError.name || 'Error', cause: saveError }); }
      onError({ phase: 'extract', error: error.name || 'Error', cause: error });
      const receivedAt = Date.parse(job.receivedAt || '');
      if (!retry && typeof sendFailureReply === 'function' && Number.isFinite(receivedAt) && clock() < receivedAt + REPLY_WINDOW_MS) {
        try { await sendFailureReply({ installerId: job.installerId, phone: job.phone, messageId: job.messageId, ...(error.localReview ? {localReview:true} : {}) }); }
        catch (replyError) { onError({ phase: 'send-failure-reply', error: replyError.name || 'Error', cause: replyError }); }
      }
      return true;
    }

    const replyClaim = await updateClaim(job, (_installer, item, state) => {
      item.surveyDraft = {
        version: 1, createdAt: new Date(clock()).toISOString(), draft: extracted.draft,
        missing: extracted.missing, sizing: extracted.sizing || null,
        wattageDefaults: Array.isArray(extracted.wattageDefaults) ? extracted.wattageDefaults : [],
        sourceMessageIds: job.sourceMessageIds || [item.id],
        sourceMessageCount: (job.sourceMessageIds || [item.id]).length, autoPrepared: true
      };
      state.status = 'replying';
      state.replyStatus = 'not_sent';
      state.leaseId = randomUUID();
      state.leaseUntil = clock() + LEASE_MS;
      return { installerId: job.installerId, messageId: item.id, phone: verifiedPhone(_installer, normalizePhone), leaseId: state.leaseId };
    });
    if (!replyClaim) return true;

    try {
      const sent = await sendReply({ ...replyClaim, draft: extracted.draft, sizing: extracted.sizing || null, design: extracted.design,
        quoteIntake: job.quoteIntake, previousQuoteRef: job.previousQuoteRef, customerDetails: job.customerDetails,
        quoteInstallation: job.quoteInstallation,
        wattageDefaults: Array.isArray(extracted.wattageDefaults) ? extracted.wattageDefaults : [] });
      await updateClaim({ ...job, leaseId: replyClaim.leaseId }, (_installer, _item, state) => {
        state.status = 'complete';
        if (!['sent', 'delivered', 'read', 'failed'].includes(state.replyStatus)) state.replyStatus = 'accepted';
        if (sent?.messageId) state.replyMessageId = sent.messageId;
        delete state.leaseId;
        delete state.leaseUntil;
      });
    } catch (error) {
      try {
        await updateClaim({ ...job, leaseId: replyClaim.leaseId }, (_installer, _item, state) => {
          state.status = 'complete';
          state.replyStatus = 'unknown';
          delete state.leaseId;
          delete state.leaseUntil;
        });
      } catch (saveError) { onError({ phase: 'save-reply-failure', error: saveError.name || 'Error', cause: saveError }); }
      onError({ phase: 'send-reply', error: error.name || 'Error', cause: error });
    }
    return true;
  }

  function kick() {
    if (stopped || working) return working;
    working = (async () => {
      while (!stopped && await processOne()) { /* Drain due jobs serially. */ }
    })().catch(error => onError({ phase: 'worker', error: error.name || 'Error', cause: error })).finally(() => { working = null; });
    return working;
  }

  function start() {
    if (timer || stopped) return;
    timer = setInterval(kick, 2000);
    timer.unref?.();
    kick();
  }

  async function stop() {
    stopped = true;
    clearInterval(timer);
    timer = null;
    await working;
  }

  return { start, stop, kick, processOne };
}

module.exports = {
  ACTIVE_STATES, MAX_ATTEMPTS, LEASE_MS, REPLY_WINDOW_MS,
  consentActive, verifiedPhone, automaticDraftPhone, setAutomaticDraftPreference,
  enqueueAutomaticDraft, cancelAutomaticDrafts, publicAutomaticDraftState,
  createWhatsAppAutoDraftWorker
};
