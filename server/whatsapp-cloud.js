'use strict';

const { createHmac, timingSafeEqual } = require('node:crypto');

function constantTimeTextMatch(expected, supplied) {
  if (typeof expected !== 'string' || typeof supplied !== 'string' || !expected || !supplied) return false;
  const left = Buffer.from(expected, 'utf8'), right = Buffer.from(supplied, 'utf8');
  return left.length === right.length && timingSafeEqual(left, right);
}

function webhookChallenge({ mode, verifyToken, challenge, expectedToken }) {
  if (mode !== 'subscribe' || !constantTimeTextMatch(expectedToken, verifyToken)
    || typeof challenge !== 'string' || !challenge.length || challenge.length > 256
    || /[\u0000-\u001f\u007f]/.test(challenge)) return null;
  return challenge;
}

function validWebhookSignature(rawBody, signature, appSecret) {
  if (!Buffer.isBuffer(rawBody) || !rawBody.length || typeof appSecret !== 'string' || !appSecret
    || typeof signature !== 'string' || !/^sha256=[0-9a-f]{64}$/i.test(signature)) return false;
  const expected = `sha256=${createHmac('sha256', appSecret).update(rawBody).digest('hex')}`;
  return constantTimeTextMatch(expected.toLowerCase(), signature.toLowerCase());
}

function normalizeWhatsAppPhone(value) {
  if (typeof value !== 'string' || !/^\+?[0-9\s().-]+$/.test(value.trim())) return '';
  let digits = value.replace(/\D/g, '');
  if (/^0\d{10}$/.test(digits)) digits = '234' + digits.slice(1);
  return digits.length >= 8 && digits.length <= 15 && digits[0] !== '0' ? `+${digits}` : '';
}

function whatsappAiOptOutCommand(text) {
  if (typeof text !== 'string') return false;
  return /^(?:STOP|UNSUBSCRIBE|QUIT|CANCEL|END)[.!\s]*$/i.test(text.trim());
}

function isValidWhatsAppMessageId(value) {
  return typeof value === 'string' && value.length >= 8 && value.length <= 200
    && /^[\x21-\x7e]+$/.test(value);
}

function verifiedInstallersByWhatsAppPhone(installers, phone) {
  const normalized = normalizeWhatsAppPhone(phone);
  if (!normalized || !Array.isArray(installers)) return [];
  return installers.filter(installer => {
    const profilePhone = normalizeWhatsAppPhone(installer?.businessProfile?.phone);
    const verified = installer?.contactVerification?.phone;
    return profilePhone === normalized && normalizeWhatsAppPhone(verified?.number) === normalized
      && typeof verified?.verifiedAt === 'string' && Number.isFinite(Date.parse(verified.verifiedAt));
  });
}

function findVerifiedInstallerByWhatsAppPhone(installers, phone) {
  const normalized = normalizeWhatsAppPhone(phone);
  const candidates = verifiedInstallersByWhatsAppPhone(installers, normalized);
  const status = installer => {
    const link = installer.whatsappAiConsent?.phoneLink;
    return link?.number === normalized ? link.status : null;
  };
  const linked = candidates.filter(installer => status(installer) === 'linked');
  if (linked.length) return linked.length === 1 ? linked[0] : null;
  const eligible = candidates.filter(installer => status(installer) !== 'released');
  return eligible.length === 1 ? eligible[0] : null;
}

function parseIncomingTextMessages(payload) {
  if (!payload || typeof payload !== 'object' || Array.isArray(payload) || payload.object !== 'whatsapp_business_account' || !Array.isArray(payload.entry)) return [];
  const messages = [];
  for (const entry of payload.entry) {
    if (!entry || !Array.isArray(entry.changes)) continue;
    for (const change of entry.changes) {
      const value = change?.value;
      if (change?.field !== 'messages' || !value || !Array.isArray(value.messages)) continue;
      const phoneNumberId = typeof value.metadata?.phone_number_id === 'string' ? value.metadata.phone_number_id : '';
      if (!/^\d{5,30}$/.test(phoneNumberId)) continue;
      for (const message of value.messages) {
        if (!message || message.type !== 'text' || !isValidWhatsAppMessageId(message.id)) continue;
        const from = normalizeWhatsAppPhone(message.from);
        const body = typeof message.text?.body === 'string' ? message.text.body.trim() : '';
        const timestamp = typeof message.timestamp === 'string' && /^\d{1,12}$/.test(message.timestamp)
          ? Number(message.timestamp) : NaN;
        if (!from || !body || body.length > 2000 || /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/.test(body)
          || !Number.isSafeInteger(timestamp) || timestamp <= 0) continue;
        messages.push({ messageId: message.id, from, phoneNumberId, text: body, timestamp });
      }
    }
  }
  return messages;
}

function summarizeIncomingTextMessageRejections(payload) {
  const counts = {
    invalidPhoneNumberId: 0,
    unsupportedMessageType: 0,
    invalidMessageId: 0,
    invalidSender: 0,
    invalidBody: 0,
    invalidTimestamp: 0
  };
  if (!payload || typeof payload !== 'object' || Array.isArray(payload) || payload.object !== 'whatsapp_business_account' || !Array.isArray(payload.entry)) return counts;
  for (const entry of payload.entry) {
    if (!entry || !Array.isArray(entry.changes)) continue;
    for (const change of entry.changes) {
      const value = change?.value;
      if (change?.field !== 'messages' || !value || !Array.isArray(value.messages)) continue;
      const phoneNumberId = typeof value.metadata?.phone_number_id === 'string' ? value.metadata.phone_number_id : '';
      if (!/^\d{5,30}$/.test(phoneNumberId)) {
        counts.invalidPhoneNumberId += value.messages.length;
        continue;
      }
      for (const message of value.messages) {
        if (!message || message.type !== 'text') { counts.unsupportedMessageType += 1; continue; }
        if (!isValidWhatsAppMessageId(message.id)) { counts.invalidMessageId += 1; continue; }
        if (!normalizeWhatsAppPhone(message.from)) { counts.invalidSender += 1; continue; }
        const body = typeof message.text?.body === 'string' ? message.text.body.trim() : '';
        if (!body || body.length > 2000 || /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/.test(body)) { counts.invalidBody += 1; continue; }
        const timestamp = typeof message.timestamp === 'string' && /^\d{1,12}$/.test(message.timestamp)
          ? Number(message.timestamp) : NaN;
        if (!Number.isSafeInteger(timestamp) || timestamp <= 0) counts.invalidTimestamp += 1;
      }
    }
  }
  return counts;
}

function parseWhatsAppMessageStatuses(payload) {
  if (!payload || typeof payload !== 'object' || Array.isArray(payload) || payload.object !== 'whatsapp_business_account' || !Array.isArray(payload.entry)) return [];
  const statuses = [];
  const allowedStatuses = new Set(['sent', 'delivered', 'read', 'failed']);
  for (const entry of payload.entry) {
    if (!entry || !Array.isArray(entry.changes)) continue;
    for (const change of entry.changes) {
      const value = change?.value;
      if (change?.field !== 'messages' || !value || !Array.isArray(value.statuses)) continue;
      const phoneNumberId = typeof value.metadata?.phone_number_id === 'string' ? value.metadata.phone_number_id : '';
      if (!/^\d{5,30}$/.test(phoneNumberId)) continue;
      for (const status of value.statuses) {
        if (!status || !isValidWhatsAppMessageId(status.id)
          || !allowedStatuses.has(status.status) || typeof status.timestamp !== 'string' || !/^\d{1,12}$/.test(status.timestamp)) continue;
        const timestamp = Number(status.timestamp);
        if (!Number.isSafeInteger(timestamp) || timestamp <= 0) continue;
        statuses.push({ messageId: status.id, phoneNumberId, status: status.status, timestamp });
      }
    }
  }
  return statuses;
}

function advanceWhatsAppDeliveryStatus(currentStatus, incomingStatus) {
  const ranks = { accepted: 0, sent: 1, delivered: 2, read: 3 };
  if (!['sent', 'delivered', 'read', 'failed'].includes(incomingStatus)) return currentStatus || null;
  if (currentStatus === 'failed') return 'failed';
  if (incomingStatus === 'failed') return (ranks[currentStatus] ?? -1) >= ranks.delivered ? currentStatus : 'failed';
  if (ranks[incomingStatus] < (ranks[currentStatus] ?? -1)) return currentStatus || null;
  return incomingStatus;
}

function textMessagePayload(to, text) {
  const recipient = normalizeWhatsAppPhone(to);
  if (!recipient) throw new Error('WhatsApp recipient number is invalid.');
  if (typeof text !== 'string' || !text.trim() || text.length > 4096) throw new Error('WhatsApp message text must be 1–4096 characters.');
  return { messaging_product: 'whatsapp', recipient_type: 'individual', to: recipient.slice(1), type: 'text', text: { body: text.trim() } };
}

function templateMessagePayload(to, { name, languageCode, bodyParameters = [] } = {}) {
  const recipient = normalizeWhatsAppPhone(to);
  if (!recipient) throw new Error('WhatsApp recipient number is invalid.');
  if (typeof name !== 'string' || !/^[a-z0-9_]{1,512}$/.test(name)) throw new Error('WhatsApp approved template name is invalid.');
  if (typeof languageCode !== 'string' || !/^[a-z]{2,3}(?:_[A-Z]{2})?$/.test(languageCode)) throw new Error('WhatsApp template language is invalid.');
  if (!Array.isArray(bodyParameters) || bodyParameters.length > 20
    || bodyParameters.some(value => typeof value !== 'string' || !value.trim() || value.length > 1024
      || /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/.test(value))) {
    throw new Error('WhatsApp template body parameters are invalid.');
  }
  const template = { name, language: { code: languageCode } };
  if (bodyParameters.length) {
    template.components = [{
      type: 'body',
      parameters: bodyParameters.map(text => ({ type: 'text', text }))
    }];
  }
  return {
    messaging_product: 'whatsapp', recipient_type: 'individual', to: recipient.slice(1),
    type: 'template', template
  };
}

function graphPhoneUrl({ phoneNumberId, accessToken, graphApiVersion, fetchImpl }) {
  if (typeof phoneNumberId !== 'string' || !/^\d{5,30}$/.test(phoneNumberId)) throw new Error('WhatsApp phone number ID is not configured.');
  if (typeof accessToken !== 'string' || !accessToken.trim()) throw new Error('WhatsApp access token is not configured.');
  if (typeof graphApiVersion !== 'string' || !/^v\d{1,3}\.\d{1,2}$/.test(graphApiVersion)) throw new Error('WhatsApp Graph API version is invalid.');
  if (typeof fetchImpl !== 'function') throw new Error('WhatsApp delivery is unavailable.');
  return `https://graph.facebook.com/${graphApiVersion}/${phoneNumberId}`;
}

async function postWhatsAppMessage({ phoneNumberId, accessToken, graphApiVersion, payload, fetchImpl = fetch }) {
  const base = graphPhoneUrl({ phoneNumberId, accessToken, graphApiVersion, fetchImpl });
  let response;
  try {
    response = await fetchImpl(`${base}/messages`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${accessToken}`, 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
      signal: AbortSignal.timeout(10000)
    });
  } catch {
    throw new Error('WhatsApp could not be reached. Try again shortly.');
  }
  if (!response.ok) {
    let details = {};
    try { details = await response.json(); } catch {}
    const providerError = details?.error && typeof details.error === 'object' ? details.error : {};
    const error = new Error('WhatsApp rejected the message. Check the connected business number, token, and messaging permissions.');
    error.httpStatus = Number.isInteger(response.status) ? response.status : null;
    error.metaErrorCode = Number.isInteger(providerError.code) ? providerError.code : null;
    error.metaErrorSubcode = Number.isInteger(providerError.error_subcode) ? providerError.error_subcode : null;
    error.metaErrorType = typeof providerError.type === 'string' && /^[A-Za-z_]{1,80}$/.test(providerError.type)
      ? providerError.type : null;
    throw error;
  }
  let result;
  try { result = await response.json(); } catch { throw new Error('WhatsApp returned an invalid delivery response.'); }
  const id = result?.messages?.[0]?.id;
  if (typeof id !== 'string' || !id || id.length > 200) throw new Error('WhatsApp did not confirm message delivery.');
  return { messageId: id };
}

async function sendTextMessage({ phoneNumberId, accessToken, graphApiVersion, to, text, fetchImpl = fetch }) {
  return postWhatsAppMessage({ phoneNumberId, accessToken, graphApiVersion, payload: textMessagePayload(to, text), fetchImpl });
}

async function sendPdfMessage({ phoneNumberId, accessToken, graphApiVersion, to, filename, pdf, beforeSend, fetchImpl = fetch }) {
  const base = graphPhoneUrl({ phoneNumberId, accessToken, graphApiVersion, fetchImpl });
  const recipient = normalizeWhatsAppPhone(to);
  if (!recipient || !/^[a-z0-9-]{1,64}\.pdf$/i.test(filename)
    || !Buffer.isBuffer(pdf) || !pdf.length || pdf.length > 2_000_000) throw new Error('Invalid WhatsApp document.');
  const form = new FormData();
  form.set('messaging_product', 'whatsapp');
  form.set('type', 'application/pdf');
  form.set('file', new Blob([pdf], { type: 'application/pdf' }), filename);
  const response = await fetchImpl(`${base}/media`, {
    method: 'POST', headers: { Authorization: `Bearer ${accessToken}` },
    body: form, signal: AbortSignal.timeout(10000)
  });
  const media = response.ok ? await response.json().catch(() => null) : null;
  if (typeof media?.id !== 'string' || !/^\d{5,30}$/.test(media.id)) throw new Error('WhatsApp did not accept the quotation document.');
  if (beforeSend && !await beforeSend()) throw new Error('WhatsApp quote delivery is no longer authorized.');
  return postWhatsAppMessage({
    phoneNumberId, accessToken, graphApiVersion, fetchImpl,
    payload: { messaging_product: 'whatsapp', recipient_type: 'individual', to: recipient.slice(1), type: 'document', document: { id: media.id, filename } }
  });
}

async function sendTemplateMessage({ phoneNumberId, accessToken, graphApiVersion, to, name, languageCode, bodyParameters = [], fetchImpl = fetch }) {
  return postWhatsAppMessage({
    phoneNumberId, accessToken, graphApiVersion,
    payload: templateMessagePayload(to, { name, languageCode, bodyParameters }), fetchImpl
  });
}

module.exports = {
  webhookChallenge,
  validWebhookSignature,
  normalizeWhatsAppPhone,
  whatsappAiOptOutCommand,
  verifiedInstallersByWhatsAppPhone,
  findVerifiedInstallerByWhatsAppPhone,
  parseIncomingTextMessages,
  summarizeIncomingTextMessageRejections,
  parseWhatsAppMessageStatuses,
  advanceWhatsAppDeliveryStatus,
  textMessagePayload,
  sendTextMessage,
  sendPdfMessage,
  templateMessagePayload,
  sendTemplateMessage
};
