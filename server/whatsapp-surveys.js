const { randomUUID } = require('node:crypto');
const { MAX_MESSAGE_LENGTH } = require('./agent-survey');

const WEBHOOK_PATH = '/api/whatsapp/webhook';
const HOUR = 60 * 60 * 1000;
const REPLY_WINDOW = 24 * HOUR;
const RECEIPT_RETENTION = 72 * HOUR;
const PROCESSING_LEASE = 90_000;
const MAX_EXTRACTIONS = 3;
const MAX_WAITING = 200;
const MAX_WAITING_PER_INSTALLER = 5;
const PHONE = /^[1-9]\d{7,14}$/;
const ACTIVE = new Set(['queued', 'extracting', 'ready', 'sending']);

function verifiedNumber(account) {
  const phone = account?.businessProfile?.phone;
  const verification = account?.contactVerification?.phone;
  if (typeof phone !== 'string' || !phone.startsWith('+') || verification?.number !== phone || !verification.verifiedAt) return null;
  const digits = phone.slice(1);
  return PHONE.test(digits) ? digits : null;
}

function linkedNumber(account) {
  const verified = verifiedNumber(account);
  return verified && account.whatsappSurvey?.number === verified ? verified : null;
}

function settingsResponse(account, settings, consentVersion) {
  return {
    configured: Boolean(settings),
    enabled: Boolean(linkedNumber(account)),
    phoneVerified: Boolean(verifiedNumber(account)),
    consentAccepted: account.copilot?.consentVersion === consentVersion,
    chatUrl: settings?.chatUrl || null
  };
}

function setSurveyLink(data, account, enabled, settings, consentVersion) {
  if (!enabled) {
    delete account.whatsappSurvey;
    clearPending(data, account.id);
    return { status: 200 };
  }
  if (!settings) return { status: 503, error: 'WhatsApp surveys are not configured on this server.' };
  if (account.copilot?.consentVersion !== consentVersion) return { status: 403, error: 'Accept the Ask Sunwise AI agreement first.' };
  const number = verifiedNumber(account);
  if (!number) return { status: 409, error: 'Verify your business phone in account settings first.' };
  if (data.installers.some(other => other.id !== account.id && linkedNumber(other) === number)) {
    return { status: 409, error: 'This business number is already linked to another Sunwise account.' };
  }
  if (linkedNumber(account) !== number) account.whatsappSurvey = { number, linkId: randomUUID(), enabledAt: Date.now() };
  return { status: 200 };
}

function finish(job, state) {
  job.state = state;
  for (const key of ['text', 'reply', 'lease', 'leaseUntil', 'phone', 'consentAt', 'linkId']) delete job[key];
}

function clearPending(data, installerId) {
  for (const job of data.whatsappSurveyJobs || []) {
    if (job.installerId === installerId && ACTIVE.has(job.state)) finish(job, 'cancelled');
  }
}

function pendingAccount(data, job, consentVersion) {
  const account = data.installers.find(item => item.id === job.installerId);
  return linkedNumber(account) === job.phone && account.whatsappSurvey.linkId === job.linkId
    && account.copilot?.consentVersion === consentVersion && account.copilot.consentAt === job.consentAt ? account : null;
}

function enqueue(data, messages, consentVersion, now) {
  const jobs = data.whatsappSurveyJobs ||= [];
  const known = new Set(jobs.map(job => job.id));
  for (const message of messages) {
    if (known.has(message.id)) continue;
    const matches = data.installers.filter(account => linkedNumber(account) === message.phone);
    if (matches.length !== 1) continue;
    const [account] = matches;
    if (message.sentAt + 1000 <= account.whatsappSurvey.enabledAt) continue;
    if (message.text.toUpperCase() === 'STOP') {
      delete account.whatsappSurvey;
      clearPending(data, account.id);
      jobs.push({ id: message.id, sentAt: message.sentAt, installerId: account.id, state: 'stopped' });
      known.add(message.id);
      continue;
    }
    if (account.copilot?.consentVersion !== consentVersion) continue;
    const waiting = jobs.filter(job => ACTIVE.has(job.state));
    if (waiting.length >= MAX_WAITING || waiting.filter(job => job.installerId === account.id).length >= MAX_WAITING_PER_INSTALLER) {
      throw Object.assign(new Error('Survey queue is busy.'), { status: 503 });
    }
    const { text, ...received } = message;
    jobs.push({
      ...received, installerId: account.id, consentAt: account.copilot.consentAt, linkId: account.whatsappSurvey.linkId,
      text: text.length <= MAX_MESSAGE_LENGTH ? text : null,
      state: 'queued', attempts: 0, nextAt: now
    });
    known.add(message.id);
  }
}

function cleanJobs(data, now, consentVersion) {
  const jobs = data.whatsappSurveyJobs ||= [];
  data.whatsappSurveyJobs = jobs.filter(job => job.sentAt + RECEIPT_RETENTION > now);
  for (const job of data.whatsappSurveyJobs) {
    if (!ACTIVE.has(job.state)) continue;
    if (job.sentAt + REPLY_WINDOW <= now || !pendingAccount(data, job, consentVersion)) finish(job, 'cancelled');
    else if (job.state === 'sending' && job.leaseUntil <= now) finish(job, 'delivery_unknown');
    else if (job.state === 'extracting' && job.leaseUntil <= now) {
      if (job.attempts >= MAX_EXTRACTIONS) finish(job, 'failed');
      else job.state = 'queued';
    }
  }
  return data.whatsappSurveyJobs;
}

function createWhatsAppSurveys({ settings, readStore, updateStore, consentVersion, extractSurvey, finishSurvey, takeAiLimit }) {
  let timer;
  let working;
  let stopped = false;

  async function sendReply(job) {
    const snapshot = await readStore();
    const stored = snapshot.whatsappSurveyJobs?.find(item => item.id === job.id);
    if (stored?.lease !== job.lease || !pendingAccount(snapshot, job, consentVersion) || Date.now() >= job.sentAt + REPLY_WINDOW) return 'cancelled';
    return settings.transport.sendReply(job);
  }

  async function extract(job) {
    let extraction;
    let failure;
    let retry = false;
    try {
      const account = pendingAccount(await readStore(), job, consentVersion);
      if (!account) return null;
      if (!job.text) failure = 'Please resend your survey in one text message of up to 3,000 characters.';
      else if (!(await takeAiLimit(account.id)).allowed) failure = 'You’ve reached the hourly Sunwise AI limit. Try again later.';
      else extraction = await extractSurvey(job.text);
    } catch (error) {
      retry = error.name === 'AbortError' || error.name === 'TimeoutError' || error.name === 'TypeError'
        || error.providerStatus === 429 || error.providerStatus >= 500;
      failure = 'Sunwise couldn’t prepare that survey. Please try again or open Ask Sunwise on the website.';
      console.error(JSON.stringify({ event: 'whatsapp_survey_extraction_failed', error: error.name }));
    }
    return { extraction, failure, retry };
  }

  async function processNext() {
    const snapshot = await readStore();
    const now = Date.now();
    if (!(snapshot.whatsappSurveyJobs || []).some(job => job.sentAt + RECEIPT_RETENTION <= now
      || (ACTIVE.has(job.state) && (job.sentAt + REPLY_WINDOW <= now
        || ((job.state === 'queued' || job.state === 'ready') ? job.nextAt <= now : job.leaseUntil <= now))))) return false;
    const job = await updateStore(data => {
      const jobs = cleanJobs(data, now, consentVersion);
      const next = jobs.find(item => (item.state === 'ready' || item.state === 'queued') && item.nextAt <= now);
      if (!next) return null;
      next.state = next.state === 'ready' ? 'sending' : 'extracting';
      if (next.state === 'extracting') next.attempts++;
      next.lease = randomUUID();
      next.leaseUntil = now + PROCESSING_LEASE;
      return { ...next };
    });
    if (!job) return false;
    const result = job.state === 'sending' ? await sendReply(job) : await extract(job);
    await updateStore(data => {
      const stored = data.whatsappSurveyJobs?.find(item => item.id === job.id && item.lease === job.lease);
      if (!stored) return;
      const account = pendingAccount(data, job, consentVersion);
      if (!account || !result || Date.now() >= job.sentAt + REPLY_WINDOW) return finish(stored, 'cancelled');
      if (job.state === 'sending') {
        if (result !== 'rate_limited' || (stored.sendRetries || 0) >= 2) return finish(stored, result);
        stored.sendRetries = (stored.sendRetries || 0) + 1;
        stored.state = 'ready';
        stored.nextAt = Date.now() + 60_000;
      } else if (result.retry && job.attempts < MAX_EXTRACTIONS) {
        stored.state = 'queued';
        stored.nextAt = Date.now() + 15_000 * job.attempts;
      } else {
        let outcome;
        let failure = result.failure;
        if (!failure) {
          try { outcome = finishSurvey(account, result.extraction); }
          catch (error) {
            if (error.status !== 422) throw error;
            failure = 'Sunwise couldn’t calculate this survey. Review the appliance details in Ask Sunwise.';
          }
        }
        const url = outcome?.reviewPath && new URL(outcome.reviewPath, settings.origin).href;
        stored.reply = failure || ((outcome?.reply || 'Please enter the survey on the Sunwise website.') + (url ? '\n\nReview your draft: ' + url : ''));
        stored.state = 'ready';
        stored.nextAt = Date.now();
        delete stored.text;
      }
      delete stored.lease;
      delete stored.leaseUntil;
    });
    return true;
  }

  function kick() {
    if (!settings || stopped || working) return;
    working = (async () => {
      while (!stopped && await processNext()) { /* Drain due work through the shared store. */ }
    })().catch(error => {
      console.error(JSON.stringify({ event: 'whatsapp_survey_worker_failed', error: error.name }));
    }).finally(() => { working = null; });
  }

  async function webhook(req, res, url) {
    if (!settings) { res.writeHead(404).end(); return; }
    const incoming = await settings.transport.receive(req, url);
    if (!incoming.messages) {
      res.writeHead(incoming.status, incoming.headers || {}).end(incoming.body);
      return;
    }
    const now = Date.now();
    const messages = incoming.messages.filter(message => message.sentAt <= now + 60_000 && message.sentAt + REPLY_WINDOW > now);
    if (messages.length) await updateStore(data => enqueue(data, messages, consentVersion, now));
    res.writeHead(200).end();
    if (messages.length) kick();
  }

  return {
    webhook,
    start() { if (settings) { timer = setInterval(kick, 2000); timer.unref(); kick(); } },
    async stop() { stopped = true; clearInterval(timer); await working; }
  };
}

module.exports = { WEBHOOK_PATH, createWhatsAppSurveys, settingsResponse, setSurveyLink, clearPending };
