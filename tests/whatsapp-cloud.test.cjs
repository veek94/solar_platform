'use strict';

const assert = require('node:assert/strict');
const { createHmac } = require('node:crypto');
const test = require('node:test');
const {
  webhookChallenge,
  validWebhookSignature,
  normalizeWhatsAppPhone,
  findVerifiedInstallerByWhatsAppPhone,
  parseIncomingTextMessages,
  parseWhatsAppMessageStatuses,
  advanceWhatsAppDeliveryStatus,
  textMessagePayload,
  sendTextMessage,
  templateMessagePayload,
  sendTemplateMessage
} = require('../server/whatsapp-cloud');

test('WhatsApp webhook challenge only echoes a safe challenge for the configured token', () => {
  assert.equal(webhookChallenge({ mode: 'subscribe', verifyToken: 'secret', challenge: 'abc123', expectedToken: 'secret' }), 'abc123');
  assert.equal(webhookChallenge({ mode: 'subscribe', verifyToken: 'wrong', challenge: 'abc123', expectedToken: 'secret' }), null);
  assert.equal(webhookChallenge({ mode: 'unsubscribe', verifyToken: 'secret', challenge: 'abc123', expectedToken: 'secret' }), null);
  assert.equal(webhookChallenge({ mode: 'subscribe', verifyToken: 'secret', challenge: 'bad\nvalue', expectedToken: 'secret' }), null);
  assert.equal(webhookChallenge({ mode: 'subscribe', verifyToken: 'secret', challenge: 'x'.repeat(257), expectedToken: 'secret' }), null);
});

test('WhatsApp webhook signature authenticates the exact raw request bytes', () => {
  const raw = Buffer.from('{"object":"whatsapp_business_account"}');
  const signature = `sha256=${createHmac('sha256', 'app-secret').update(raw).digest('hex')}`;
  assert.equal(validWebhookSignature(raw, signature, 'app-secret'), true);
  assert.equal(validWebhookSignature(Buffer.from(`${raw.toString()} `), signature, 'app-secret'), false);
  assert.equal(validWebhookSignature(raw, 'sha256=not-a-signature', 'app-secret'), false);
  assert.equal(validWebhookSignature(raw, signature, ''), false);
});

test('WhatsApp phone normalization accepts Nigerian local and international formats', () => {
  assert.equal(normalizeWhatsAppPhone('+234 803-123-4567'), '+2348031234567');
  assert.equal(normalizeWhatsAppPhone('234 (803) 123 4567'), '+2348031234567');
  assert.equal(normalizeWhatsAppPhone('08031234567'), '+2348031234567');
  assert.equal(normalizeWhatsAppPhone('0808 343 1852'), '+2348083431852');
  assert.equal(normalizeWhatsAppPhone('call me 2348031234567'), '');
});

test('WhatsApp sender resolves only to one installer whose same number is verified', () => {
  const account = {
    id: 'installer-a', businessProfile: { phone: '+2348031234567' },
    contactVerification: { phone: { number: '+2348031234567', verifiedAt: '2026-12-01T00:00:00.000Z' } }
  };
  assert.equal(findVerifiedInstallerByWhatsAppPhone([account], '+2348031234567'), account);
  assert.equal(findVerifiedInstallerByWhatsAppPhone([{ ...account, businessProfile: { phone: '08031234567' } }], '+2348031234567')?.id, account.id);
  assert.equal(findVerifiedInstallerByWhatsAppPhone([{ ...account, contactVerification: {} }], '+2348031234567'), null);
  assert.equal(findVerifiedInstallerByWhatsAppPhone([account, { ...account, id: 'installer-b' }], '+2348031234567'), null);
});

test('incoming WhatsApp parser extracts text only and accepts Meta wamid identifiers', () => {
  const payload = {
    object: 'whatsapp_business_account',
    entry: [{ changes: [{ field: 'messages', value: {
      metadata: { phone_number_id: '1234567890' },
      messages: [
        { id: 'wamid.HBgMNTY3ODkw', from: '2348031234567', timestamp: '1797278400', type: 'text', text: { body: 'Two freezers and one TV' } },
        { id: 'wamid.status', from: '2348031234567', timestamp: '1797278400', type: 'image', image: { id: 'media' } },
        { id: 'bad', from: '08031234567', timestamp: '1797278400', type: 'text', text: { body: 'local number' } },
        { id: 'wamid.empty', from: '2348031234567', timestamp: '1797278400', type: 'text', text: { body: '   ' } }
      ]
    } }] }]
  };
  assert.deepEqual(parseIncomingTextMessages(payload), [{
    messageId: 'wamid.HBgMNTY3ODkw', from: '+2348031234567', phoneNumberId: '1234567890',
    text: 'Two freezers and one TV', timestamp: 1797278400
  }]);
  assert.deepEqual(parseIncomingTextMessages({ object: 'page', entry: [] }), []);
});

test('WhatsApp status parser accepts only signed-account message delivery events with safe identifiers', () => {
  const payload = {
    object: 'whatsapp_business_account',
    entry: [{ changes: [{ field: 'messages', value: {
      metadata: { phone_number_id: '1234567890' },
      statuses: [
        { id: 'wamid.outbound-001', status: 'delivered', timestamp: '1797278400' },
        { id: 'bad', status: 'read', timestamp: '1797278400' },
        { id: 'wamid.bad-status', status: 'queued', timestamp: '1797278400' },
        { id: 'wamid.bad-time', status: 'sent', timestamp: '-1' }
      ]
    } }] }]
  };
  assert.deepEqual(parseWhatsAppMessageStatuses(payload), [{
    messageId: 'wamid.outbound-001', phoneNumberId: '1234567890', status: 'delivered', timestamp: 1797278400
  }]);
  assert.deepEqual(parseWhatsAppMessageStatuses({ object: 'page', entry: payload.entry }), []);
  assert.deepEqual(parseWhatsAppMessageStatuses({ ...payload, entry: [{ changes: [{ field: 'messages', value: {
    metadata: { phone_number_id: 'not-numeric' }, statuses: payload.entry[0].changes[0].value.statuses
  } }] }] }), []);
});

test('WhatsApp delivery status progression resists regressions and late failures', () => {
  assert.equal(advanceWhatsAppDeliveryStatus(null, 'sent'), 'sent');
  assert.equal(advanceWhatsAppDeliveryStatus('accepted', 'delivered'), 'delivered');
  assert.equal(advanceWhatsAppDeliveryStatus('delivered', 'sent'), 'delivered');
  assert.equal(advanceWhatsAppDeliveryStatus('read', 'failed'), 'read');
  assert.equal(advanceWhatsAppDeliveryStatus('failed', 'delivered'), 'failed');
  assert.equal(advanceWhatsAppDeliveryStatus('accepted', 'failed'), 'failed');
});

test('WhatsApp outbound message builds the Cloud API payload without exposing credentials', async () => {
  let request;
  const result = await sendTextMessage({
    phoneNumberId: '1234567890', accessToken: 'private-token', graphApiVersion: 'v99.0',
    to: '+234 803 123 4567', text: 'Received', fetchImpl: async (url, options) => {
      request = { url, options };
      return { ok: true, json: async () => ({ messages: [{ id: 'wamid.accepted-1' }] }) };
    }
  });
  assert.equal(result.messageId, 'wamid.accepted-1');
  assert.equal(request.url, 'https://graph.facebook.com/v99.0/1234567890/messages');
  assert.equal(request.options.method, 'POST');
  assert.equal(request.options.headers.Authorization, 'Bearer private-token');
  assert.deepEqual(JSON.parse(request.options.body), {
    messaging_product: 'whatsapp', recipient_type: 'individual', to: '2348031234567',
    type: 'text', text: { body: 'Received' }
  });
  assert.equal(textMessagePayload('08031234567', 'Hello').to, '2348031234567');
  assert.throws(() => textMessagePayload('call me 2348031234567', 'Hello'), /recipient number is invalid/);
  await assert.rejects(sendTextMessage({
    phoneNumberId: '1234567890', accessToken: 'private-token', graphApiVersion: 'v99.0',
    to: '+2348031234567', text: 'Received', fetchImpl: async () => ({ ok: false, status: 401 })
  }), error => !error.message.includes('private-token') && /rejected the message/.test(error.message));
  await assert.rejects(sendTextMessage({
    phoneNumberId: '1234567890', accessToken: 'private-token', graphApiVersion: 'v99.0',
    to: '+2348031234567', text: 'Received', fetchImpl: async () => ({
      ok: false, status: 403, json: async () => ({ error: {
        message: 'A private provider response that must not be logged', code: 10, error_subcode: 190,
        type: 'OAuthException'
      } })
    })
  }), error => {
    assert.equal(error.httpStatus, 403);
    assert.equal(error.metaErrorCode, 10);
    assert.equal(error.metaErrorSubcode, 190);
    assert.equal(error.metaErrorType, 'OAuthException');
    assert.doesNotMatch(error.message, /private provider response|private-token/);
    return true;
  });
});

test('WhatsApp approved template payload includes only a named language and text body parameters', () => {
  assert.deepEqual(templateMessagePayload('08031234567', {
    name: 'invoice_reminder', languageCode: 'en_GB', bodyParameters: ['Victor', 'INV-104', '150000']
  }), {
    messaging_product: 'whatsapp', recipient_type: 'individual', to: '2348031234567', type: 'template',
    template: {
      name: 'invoice_reminder', language: { code: 'en_GB' },
      components: [{ type: 'body', parameters: [
        { type: 'text', text: 'Victor' }, { type: 'text', text: 'INV-104' }, { type: 'text', text: '150000' }
      ] }]
    }
  });
  assert.deepEqual(templateMessagePayload('+2348031234567', { name: 'quote_ready', languageCode: 'en' }), {
    messaging_product: 'whatsapp', recipient_type: 'individual', to: '2348031234567', type: 'template',
    template: { name: 'quote_ready', language: { code: 'en' } }
  });
  assert.throws(() => templateMessagePayload('08031234567', { name: 'Invoice Reminder', languageCode: 'en' }), /template name is invalid/);
  assert.throws(() => templateMessagePayload('08031234567', { name: 'quote_ready', languageCode: 'en-gb' }), /template language is invalid/);
  assert.throws(() => templateMessagePayload('08031234567', { name: 'quote_ready', languageCode: 'en', bodyParameters: [{ text: 'untrusted object' }] }), /body parameters are invalid/);
  assert.throws(() => templateMessagePayload('08031234567', { name: 'quote_ready', languageCode: 'en', bodyParameters: [''] }), /body parameters are invalid/);
  assert.throws(() => templateMessagePayload('08031234567', { name: 'quote_ready', languageCode: 'en', bodyParameters: ['x'.repeat(1025)] }), /body parameters are invalid/);
  assert.throws(() => templateMessagePayload('08031234567', { name: 'quote_ready', languageCode: 'en', bodyParameters: Array(21).fill('x') }), /body parameters are invalid/);
});

test('WhatsApp approved template delivery uses the Cloud API and returns its message ID', async () => {
  let request;
  const result = await sendTemplateMessage({
    phoneNumberId: '1234567890', accessToken: 'private-token', graphApiVersion: 'v99.0',
    to: '08031234567', name: 'quote_ready', languageCode: 'en_GB', bodyParameters: ['Victor', 'https://sunwise.example/q/abc'],
    fetchImpl: async (url, options) => {
      request = { url, options };
      return { ok: true, json: async () => ({ messages: [{ id: 'wamid.template-1' }] }) };
    }
  });
  assert.deepEqual(result, { messageId: 'wamid.template-1' });
  assert.equal(request.url, 'https://graph.facebook.com/v99.0/1234567890/messages');
  assert.equal(request.options.headers.Authorization, 'Bearer private-token');
  assert.deepEqual(JSON.parse(request.options.body), {
    messaging_product: 'whatsapp', recipient_type: 'individual', to: '2348031234567', type: 'template',
    template: {
      name: 'quote_ready', language: { code: 'en_GB' },
      components: [{ type: 'body', parameters: [
        { type: 'text', text: 'Victor' }, { type: 'text', text: 'https://sunwise.example/q/abc' }
      ] }]
    }
  });
  await assert.rejects(sendTemplateMessage({
    phoneNumberId: '1234567890', accessToken: 'private-token', graphApiVersion: 'v99.0',
    to: '08031234567', name: 'quote_ready', languageCode: 'en', fetchImpl: async () => ({ ok: false, status: 401 })
  }), error => !error.message.includes('private-token') && /rejected the message/.test(error.message));
});
