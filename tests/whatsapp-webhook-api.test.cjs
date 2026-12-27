'use strict';

const assert = require('node:assert/strict');
const { createHmac, createHash, randomBytes } = require('node:crypto');
const { spawn } = require('node:child_process');
const fs = require('node:fs');
const http = require('node:http');
const net = require('node:net');
const os = require('node:os');
const path = require('node:path');
const test = require('node:test');
const { PDFDocument } = require('pdf-lib');
const { encodeStore } = require('../store-crypto');

const serverPath = path.join(__dirname, '..', 'server.js');

async function freePort() {
  const server = net.createServer();
  await new Promise((resolve, reject) => server.listen(0, '127.0.0.1', error => error ? reject(error) : resolve()));
  const port = server.address().port;
  await new Promise((resolve, reject) => server.close(error => error ? reject(error) : resolve()));
  return port;
}

async function listen(server) {
  await new Promise((resolve, reject) => server.listen(0, '127.0.0.1', error => error ? reject(error) : resolve()));
  return server.address().port;
}

async function waitForServer(url, child) {
  const deadline = Date.now() + 10000;
  while (Date.now() < deadline) {
    if (child.exitCode !== null) throw new Error(`Server exited during startup: ${child.__output}`);
    try { if ((await fetch(`${url}/healthz`)).ok) return; } catch {}
    await new Promise(resolve => setTimeout(resolve, 100));
  }
  throw new Error(`Server did not start: ${child.__output}`);
}

test('Meta webhook verification needs only the verify token; message intake stays gated by full credentials', async () => {
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'sunwise-whatsapp-verify-'));
  const port = await freePort();
  const url = `http://127.0.0.1:${port}`;
  const encryptionKey = randomBytes(32);
  const verifyToken = 'test-meta-verify-token';
  const child = spawn(process.execPath, [serverPath], {
    cwd: path.join(__dirname, '..'),
    env: {
      ...process.env, NODE_ENV: 'test', HOST: '127.0.0.1', PORT: String(port),
      STORAGE_BACKEND: 'file', DATA_DIR: dataDir, DATABASE_URL: '', TEST_POSTGRES_URL: '',
      DATA_ENCRYPTION_KEY: encryptionKey.toString('base64'),
      WHATSAPP_VERIFY_TOKEN: verifyToken, WHATSAPP_APP_SECRET: '', WHATSAPP_PHONE_NUMBER_ID: ''
    },
    stdio: ['ignore', 'pipe', 'pipe']
  });
  child.__output = '';
  child.stdout.on('data', chunk => { child.__output += chunk.toString(); });
  child.stderr.on('data', chunk => { child.__output += chunk.toString(); });
  try {
    await waitForServer(url, child);
    assert.equal((await fetch(`${url}/api/whatsapp/setup`)).status, 401, 'WhatsApp setup is private to the signed-in installer');
    const challengeUrl = new URL(`${url}/api/webhooks/whatsapp`);
    challengeUrl.searchParams.set('hub.mode', 'subscribe');
    challengeUrl.searchParams.set('hub.verify_token', verifyToken);
    challengeUrl.searchParams.set('hub.challenge', 'meta-handshake-challenge');
    const challengeResponse = await fetch(challengeUrl);
    assert.equal(challengeResponse.status, 200);
    assert.equal(await challengeResponse.text(), 'meta-handshake-challenge');

    challengeUrl.searchParams.set('hub.verify_token', 'wrong-token');
    assert.equal((await fetch(challengeUrl)).status, 403);

    const intakeResponse = await fetch(`${url}/api/webhooks/whatsapp`, {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}'
    });
    assert.equal(intakeResponse.status, 503, 'inbound messages remain disabled until app secret and phone-number ID are configured');
  } finally {
    child.kill();
    fs.rmSync(dataDir, { recursive: true, force: true });
  }
});

test('WhatsApp webhook verifies Meta callbacks, saves only verified senders once, and exposes review state to owner', async () => {
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'sunwise-whatsapp-api-'));
  const port = await freePort();
  const url = `http://127.0.0.1:${port}`;
  const appSecret = 'test-meta-app-secret';
  let providerRequest;
  let providerGenerationCount = 0;
  let outboundReplyId = '';
  let outboundReplyCount = 0;
  const outboundTexts = [];
  const outboundDocuments = [];
  let mediaUploads = 0;
  let sendEarlyDeliveryCallback = false;
  let sendEarlySurveyDeliveryCallback = false;
  let sendEarlyFailureCallback = false;
  let failNextWhatsAppReply = false;
  let failNextSurveyReply = false;
  let generatedCommand = {
    answer: 'I can prepare this quote change for review. Nothing has been saved yet.',
    actions: [{
      type: 'prepare_quote_change', projectId: 'project-command-001', view: null, label: 'Review updated quote',
      edits: [{ operation: 'set_quantity', catalogId: 'catalog-inverter-001', quantity: 2 }],
      profileField: null, profileValue: null
    }]
  };
  const makeStatusPayload = (messageId, status, timestamp = Math.floor(Date.now() / 1000), phoneNumberId = '1234567890') => Buffer.from(JSON.stringify({
    object: 'whatsapp_business_account',
    entry: [{ changes: [{ field: 'messages', value: {
      metadata: { phone_number_id: phoneNumberId },
      statuses: [{ id: messageId, status, timestamp: String(timestamp) }]
    } }] }]
  }));
  const postWebhook = (raw, signature = createHmac('sha256', appSecret).update(raw).digest('hex')) => fetch(`${url}/api/webhooks/whatsapp`, {
    method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Hub-Signature-256': `sha256=${signature}` }, body: raw
  });
  const generatedDraft = {
    customerName: 'Amina Yusuf', customerPhone: null, projectName: null, address: null,
    city: 'Lagos', state: 'Lagos',
    backupWindow: { start: null, end: null },
    appliances: [{ name: 'Freezer', qty: 2, watts: null, hoursPerDay: null, backupHours: null }]
  };
  const generatedSizingDraft = {
    ...generatedDraft,
    appliances: [{ name: 'Freezer', qty: 2, watts: 200, hoursPerDay: 8, backupHours: 6 }]
  };
  const aiMock = http.createServer((req, res) => {
    let body = '';
    req.setEncoding('utf8');
    req.on('data', chunk => { body += chunk; });
    req.on('end', () => {
      providerRequest = { headers: req.headers, body: JSON.parse(body) };
      providerGenerationCount++;
      res.writeHead(200, { 'Content-Type': 'application/json' });
      const formatName = providerRequest.body.text?.format?.name;
      const input = JSON.stringify(providerRequest.body.input);
      const sizingConversation = input.includes('Two freezers rated 200 W each, used 8 hours daily');
      const correction = input.includes('use the freezers for 7 hours a day');
      const followup = input.includes('about six hours for both') && input.includes('pendingQuestion') && input.includes('backupHours');
      const output = formatName === 'sunwise_whatsapp_command' ? generatedCommand : followup ? { ...generatedSizingDraft, state: null } : correction
        ? { ...generatedSizingDraft, appliances: [{ ...generatedSizingDraft.appliances[0], hoursPerDay: 7 }] }
        : sizingConversation ? { ...generatedSizingDraft, state: null, appliances: [{ ...generatedSizingDraft.appliances[0], backupHours: null }] } : generatedDraft;
      res.end(JSON.stringify({ status: 'completed', output_text: JSON.stringify(output) }));
    });
  });
  const aiPort = await listen(aiMock);
  const whatsappMock = http.createServer((req, res) => {
    let requestBody = '';
    req.setEncoding('utf8');
    req.on('data', chunk => { requestBody += chunk; });
    req.on('end', () => {
      void (async () => {
        if (req.url === '/media') {
          assert.match(req.headers['content-type'], /^multipart\/form-data;/);
          assert.match(requestBody, /Content-Type: application\/pdf/);
          assert.match(requestBody, /%PDF-/);
          mediaUploads++;
          res.writeHead(200, { 'Content-Type': 'application/json' });
          return res.end(JSON.stringify({ id: '12345678901' }));
        }
        outboundReplyCount++;
        outboundReplyId = `wamid.outbound-receipt-${outboundReplyCount}`;
        if (sendEarlyDeliveryCallback) {
          sendEarlyDeliveryCallback = false;
          const callback = await postWebhook(makeStatusPayload(outboundReplyId, 'delivered'));
          assert.equal(callback.status, 200, 'Meta delivery status can arrive before the send API response is persisted');
        }
        if (sendEarlyFailureCallback) {
          sendEarlyFailureCallback = false;
          const callback = await postWebhook(makeStatusPayload(outboundReplyId, 'failed'));
          assert.equal(callback.status, 200, 'Meta failure status can arrive before the send API response is persisted');
        }
        const message = JSON.parse(requestBody);
        if (message.type === 'document') {
          outboundDocuments.push(message);
          res.writeHead(200, { 'Content-Type': 'application/json' });
          return res.end(JSON.stringify({ messages: [{ id: outboundReplyId }] }));
        }
        const outboundText = message.text.body;
        outboundTexts.push(outboundText);
        if (outboundText.includes('/workspace#whatsapp-draft=') && sendEarlySurveyDeliveryCallback) {
          sendEarlySurveyDeliveryCallback = false;
          const callback = await postWebhook(makeStatusPayload(outboundReplyId, 'delivered'));
          assert.equal(callback.status, 200, 'the automatic review-link delivery callback can arrive before its message ID is saved');
        }
        if (outboundText.includes('/workspace#whatsapp-draft=') && failNextSurveyReply) {
          failNextSurveyReply = false;
          res.writeHead(503, { 'Content-Type': 'application/json' });
          return res.end(JSON.stringify({ error: { message: 'temporary survey reply failure' } }));
        }
        if (failNextWhatsAppReply) {
          failNextWhatsAppReply = false;
          res.writeHead(503, { 'Content-Type': 'application/json' });
          return res.end(JSON.stringify({ error: { message: 'temporary failure' } }));
        }
        assert.ok(outboundText);
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ messages: [{ id: outboundReplyId }] }));
      })().catch(error => {
        res.writeHead(500, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: error.message }));
      });
    });
  });
  const whatsappPort = await listen(whatsappMock);
  const encryptionKey = randomBytes(32);
  const sessionToken = randomBytes(32).toString('base64url');
  const installerId = 'e2d9f88f-1035-4d57-bfa1-0264997d2be1';
  const verifiedPhone = '+2348031234567';
  fs.writeFileSync(path.join(dataDir, 'store.json'), encodeStore({
    installers: [{
      id: installerId, name: 'Test Installer', email: 'installer@example.test',
      businessProfile: { businessName: 'Test Solar', phone: verifiedPhone },
      contactVerification: { phone: { number: verifiedPhone, verifiedAt: '2026-12-01T00:00:00.000Z' } },
      workspace: {
        projects: [{
          id: 'project-command-001', name: 'Command Review Project', status: 'Customer accepted', createdAt: '2026-12-19T10:00:00.000Z',
          customerName: 'Private Customer', customerPhone: '+2348031234567', quoteRevision: 3,
          design: {}, appliances: [{ name: 'Freezer', qty: 1, watts: 180, hours: 8, backupHours: 4 }],
          items: [{ catalogId: 'catalog-inverter-001', category: 'Inverter', label: 'Test 1 kVA inverter', qty: 1, price: 100000, cost: 70000 }]
        }],
        catalog: [
          { id: 'catalog-inverter-001', category: 'Inverter', brand: 'Test Brand', name: '1 kVA inverter', spec: '48 V', capacity: 1, unit: 'kVA', warrantyYears: 3, stock: 'In stock', price: 100000, cost: 70000 },
          { id: 'catalog-whatsapp-inverter', category: 'Inverter', name: 'Verified Hybrid', capacity: 2, unit: 'kVA', stock: 'In stock', price: 250000, technicalSpecs: {
            ratedVa: 2000, surgeVa: 3500, systemV: 48, vdcMax: 500, mpptMin: 120, mpptMax: 450, nMppt: 2, maxIscPerMppt: 30, maxPvInputW: 4000
          } },
          { id: 'catalog-whatsapp-battery', category: 'Battery', name: 'LFP 5 kWh', capacity: 5, stock: 'In stock', price: 500000, technicalSpecs: {
            chemistry: 'lifepo4', moduleV: 48, moduleAh: 105, maxDischargeA: 100
          } },
          { id: 'catalog-whatsapp-panel', category: 'Solar panel', name: 'Panel 550 W', capacity: 550, unit: 'W', stock: 'In stock', price: 0, cost: 78000, technicalSpecs: {
            wp: 550, voc: 49.5, vmp: 41.5, isc: 14, tcVoc: -0.0025, tcVmp: -0.0029
          } },
          { id: 'catalog-whatsapp-breaker', category: 'Breaker', name: 'AC Breaker 20 A', stock: 'In stock', price: 0, technicalSpecs: {
            circuit: 1, ratedA: 20, ratedVoltageV: 240, interruptingKa: 6, poles: 2
          } }
        ],
        invoices: []
      }
    }],
    sessions: [{ hash: createHash('sha256').update(sessionToken).digest('hex'), installerId, expires: Date.now() + 60_000 }]
  }, encryptionKey), { mode: 0o600 });
  const child = spawn(process.execPath, [serverPath], {
    cwd: path.join(__dirname, '..'),
    env: {
      ...process.env, NODE_ENV: 'test', HOST: '127.0.0.1', PORT: String(port),
      STORAGE_BACKEND: 'file', DATA_DIR: dataDir, DATABASE_URL: '', TEST_POSTGRES_URL: '',
      DATA_ENCRYPTION_KEY: encryptionKey.toString('base64'), PUBLIC_ORIGIN: url,
      OPENAI_API_KEY: 'test-openai-key', OPENAI_TEST_ENDPOINT: `http://127.0.0.1:${aiPort}/v1/responses`,
      WHATSAPP_VERIFY_TOKEN: 'test-verify-token', WHATSAPP_APP_SECRET: appSecret,
      WHATSAPP_PHONE_NUMBER_ID: '1234567890', WHATSAPP_ACCESS_TOKEN: 'test-meta-token', WHATSAPP_GRAPH_API_VERSION: 'v99.0',
      WHATSAPP_TEST_ENDPOINT: `http://127.0.0.1:${whatsappPort}/messages`
    },
    stdio: ['ignore', 'pipe', 'pipe']
  });
  child.__output = '';
  child.stdout.setEncoding('utf8').on('data', chunk => { child.__output += chunk; });
  child.stderr.setEncoding('utf8').on('data', chunk => { child.__output += chunk; });

  try {
    await waitForServer(url, child);
    const challengeUrl = new URL('/api/webhooks/whatsapp', url);
    challengeUrl.searchParams.set('hub.mode', 'subscribe');
    challengeUrl.searchParams.set('hub.verify_token', 'test-verify-token');
    challengeUrl.searchParams.set('hub.challenge', 'challenge-random');
    const challengeResponse = await fetch(challengeUrl);
    assert.equal(challengeResponse.status, 200);
    assert.equal(await challengeResponse.text(), 'challenge-random');

    const invalidChallengeUrl = new URL(challengeUrl);
    invalidChallengeUrl.searchParams.set('hub.verify_token', 'wrong');
    assert.equal((await fetch(invalidChallengeUrl)).status, 403);

    const makePayload = (messageId, from = '2348031234567', phoneNumberId = '1234567890', body = 'Two freezers, one TV and three lamps') => Buffer.from(JSON.stringify({
      object: 'whatsapp_business_account',
      entry: [{ changes: [{ field: 'messages', value: {
        metadata: { phone_number_id: phoneNumberId },
        messages: [{ id: messageId, from, timestamp: String(Math.floor(Date.now() / 1000)), type: 'text', text: { body } }]
      } }] }]
    }));
    const cookie = { Cookie: `sunwise_session=${sessionToken}` };
    let setupResponse = await fetch(`${url}/api/whatsapp/setup`, { headers: cookie });
    assert.equal(setupResponse.status, 200);
    assert.deepEqual(await setupResponse.json(), {
      state: 'send-message', smsAvailable: false, phoneHint: verifiedPhone.slice(-4), displayNumber: '+2349113391992'
    }, 'a verified installer is prompted to open the configured business WhatsApp number');
    const raw = makePayload('wamid.first-message-001');
    assert.equal((await postWebhook(raw, '00'.repeat(32))).status, 401);
    const valid = await postWebhook(raw);
    assert.equal(valid.status, 200);
    assert.deepEqual(await valid.json(), { received: true });
    assert.equal((await postWebhook(raw)).status, 200);

    const readInboxUntil = async (messageId, predicate, timeoutMs = 10_000) => {
      const deadline = Date.now() + timeoutMs;
      let latestInbox = null;
      while (Date.now() < deadline) {
        const response = await fetch(`${url}/api/whatsapp/inbox`, { headers: cookie });
        assert.equal(response.status, 200);
        const current = await response.json();
        latestInbox = current;
        const message = current.messages.find(item => item.id === messageId);
        if (message && predicate(message, current)) return { message, inbox: current };
        await new Promise(resolve => setTimeout(resolve, 40));
      }
      throw new Error(`Timed out waiting for WhatsApp inbox message ${messageId}. Latest inbox IDs: ${JSON.stringify(latestInbox?.messages?.map(item => item.id) || [])}. Server output: ${child.__output.slice(-3000)}`);
    };
    let inboxResponse = await fetch(`${url}/api/whatsapp/inbox`, { headers: cookie });
    assert.equal(inboxResponse.status, 200);
    let inbox = await inboxResponse.json();
    assert.equal(inbox.receiveConfigured, true);
    assert.equal(inbox.replyConfigured, true);
    assert.equal(inbox.messages.length, 1);
    assert.equal(inbox.messages[0].message, 'Two freezers, one TV and three lamps');
    assert.equal(inbox.messages[0].status, 'new');
    assert.equal(inbox.messages[0].acknowledgementStatus, 'accepted');
    assert.equal(typeof outboundReplyId, 'string');
    assert.equal(Object.hasOwn(inbox.messages[0], 'from'), false);
    setupResponse = await fetch(`${url}/api/whatsapp/setup`, { headers: cookie });
    assert.equal((await setupResponse.json()).state, 'connected', 'the first verified inbound WhatsApp message marks the workspace connected');

    const deliveredAt = Math.floor(Date.now() / 1000);
    assert.equal((await postWebhook(makeStatusPayload(outboundReplyId, 'delivered', deliveredAt))).status, 200);
    inboxResponse = await fetch(`${url}/api/whatsapp/inbox`, { headers: cookie });
    inbox = await inboxResponse.json();
    assert.equal(inbox.messages[0].acknowledgementStatus, 'delivered');
    assert.equal(inbox.messages[0].acknowledgementStatusAt, new Date(deliveredAt * 1000).toISOString());
    assert.equal((await postWebhook(makeStatusPayload(outboundReplyId, 'sent', deliveredAt - 30))).status, 200, 'out-of-order status callbacks are acknowledged');
    inboxResponse = await fetch(`${url}/api/whatsapp/inbox`, { headers: cookie });
    inbox = await inboxResponse.json();
    assert.equal(inbox.messages[0].acknowledgementStatus, 'delivered', 'older callbacks cannot regress delivery state');
    assert.equal((await postWebhook(makeStatusPayload(outboundReplyId, 'read', deliveredAt + 1, '8888888888'))).status, 200);
    inboxResponse = await fetch(`${url}/api/whatsapp/inbox`, { headers: cookie });
    inbox = await inboxResponse.json();
    assert.equal(inbox.messages[0].acknowledgementStatus, 'delivered', 'callbacks for another phone number are ignored');

    const requestHeaders = { ...cookie, Origin: url, 'Content-Type': 'application/json' };
    const preparePath = `${url}/api/whatsapp/inbox/wamid.first-message-001/prepare-survey`;
    const deniedBeforeConsent = await fetch(preparePath, { method: 'POST', headers: requestHeaders, body: '{}' });
    assert.equal(deniedBeforeConsent.status, 403);
    const commandPath = `${url}/api/whatsapp/inbox/wamid.first-message-001/prepare-command`;
    const commandDeniedBeforeConsent = await fetch(commandPath, { method: 'POST', headers: requestHeaders, body: '{}' });
    assert.equal(commandDeniedBeforeConsent.status, 403);
    assert.equal(providerRequest, undefined);
    const consentResponse = await fetch(`${url}/api/whatsapp/ai-consent`, {
      method: 'POST', headers: requestHeaders, body: JSON.stringify({ accepted: true })
    });
    assert.equal(consentResponse.status, 200);
    assert.deepEqual(await consentResponse.json(), { ok: true, aiConsentAccepted: true, aiConsentVersion: '2026-12-v2' });
    const commandPrepared = await fetch(commandPath, { method: 'POST', headers: requestHeaders, body: JSON.stringify({ projectId: 'project-command-001' }) });
    assert.equal(commandPrepared.status, 200, 'the command route is available after the consent request above');
    const commandResult = await commandPrepared.json();
    assert.equal(commandResult.commandDraft.action.type, 'prepare_quote_change');
    assert.equal(Object.hasOwn(commandResult.commandDraft.action, 'proposalId'), false, 'proposal tokens are never returned to the browser');
    assert.equal(commandResult.commandDraft.replyStatus, 'accepted');
    assert.match(outboundTexts.at(-1), /workspace#whatsapp-command=wamid\.first-message-001/);
    const repliesAfterCommand = outboundReplyCount;
    assert.equal((await fetch(commandPath, { method: 'POST', headers: requestHeaders, body: '{}' })).status, 200);
    assert.equal(outboundReplyCount, repliesAfterCommand, 'repeated command preparation does not send duplicate replies');
    const commandInput = JSON.stringify(providerRequest.body.input);
    assert.match(commandInput, /catalog-inverter-001/);
    assert.doesNotMatch(commandInput, /70000|Private Customer|\+2348031234567/);
    inboxResponse = await fetch(`${url}/api/whatsapp/inbox`, { headers: cookie });
    inbox = await inboxResponse.json();
    const visibleCommand = inbox.messages.find(item => item.id === 'wamid.first-message-001').commandDraft;
    assert.equal(visibleCommand.action.label, 'Review prepared quote');
    assert.equal(Object.hasOwn(visibleCommand, 'proposal'), false, 'private quote proposal records stay server-side');
    const commandRedeemPath = `${url}/api/whatsapp/inbox/wamid.first-message-001/command-proposals/redeem`;
    const commandRedeemed = await fetch(commandRedeemPath, { method: 'POST', headers: requestHeaders, body: '{}' });
    assert.equal(commandRedeemed.status, 200);
    const quoteProposal = await commandRedeemed.json();
    assert.equal(quoteProposal.kind, 'quote_change');
    assert.equal(quoteProposal.items[0].qty, 2);
    const unchangedWorkspace = await fetch(`${url}/api/workspace`, { headers: cookie }).then(response => response.json());
    assert.equal(unchangedWorkspace.workspace.projects.find(item => item.id === 'project-command-001').items[0].qty, 1, 'opening the proposal never saves its quote changes');
    assert.equal((await fetch(commandRedeemPath, { method: 'POST', headers: requestHeaders, body: '{}' })).status, 410, 'command proposals are single-use');
    const redeemedInbox = await fetch(`${url}/api/whatsapp/inbox`, { headers: cookie }).then(response => response.json());
    assert.equal(redeemedInbox.messages.find(item => item.id === 'wamid.first-message-001').commandDraft.action, null);
    assert.equal(redeemedInbox.messages.find(item => item.id === 'wamid.first-message-001').commandDraft.redeemed, true);
    const preparedResponse = await fetch(preparePath, { method: 'POST', headers: requestHeaders, body: '{}' });
    assert.equal(preparedResponse.status, 200);
    const prepared = await preparedResponse.json();
    assert.equal(prepared.surveyDraft.draft.appliances[0].watts, 180, 'WhatsApp draft uses this installer’s prior saved freezer wattage');
    assert.deepEqual(prepared.surveyDraft.wattageDefaults, [{
      applianceIndex: 0, applianceName: 'Freezer', watts: 180,
      sourceProjectName: 'Command Review Project', sourceProjectCreatedAt: '2026-12-19T10:00:00.000Z'
    }]);
    assert.ok(!prepared.surveyDraft.missing.includes('Freezer wattage'));
    assert.equal(providerRequest.headers.authorization, 'Bearer test-openai-key');
    assert.equal(providerRequest.body.store, false);
    assert.match(JSON.stringify(providerRequest.body.input), /Two freezers, one TV and three lamps/);
    sendEarlyDeliveryCallback = true;
    const secondMessage = await postWebhook(makePayload('wamid.second-message-002', verifiedPhone.slice(1), '1234567890', 'The freezer is 300 watts, used 8 hours daily and 4 hours on backup.'));
    assert.equal(secondMessage.status, 200);
    inboxResponse = await fetch(`${url}/api/whatsapp/inbox`, { headers: cookie });
    inbox = await inboxResponse.json();
    assert.equal(inbox.messages.find(item => item.id === 'wamid.second-message-002').acknowledgementStatus, 'delivered', 'early delivery callbacks are applied after the outbound ID is linked');
    const invalidBatch = await fetch(preparePath, { method: 'POST', headers: requestHeaders, body: JSON.stringify({ messageIds: ['wamid.first-message-001', 'wamid.missing-message'] }) });
    assert.equal(invalidBatch.status, 404, 'messages outside this installer inbox cannot be included');
    const batchResponse = await fetch(preparePath, {
      method: 'POST', headers: requestHeaders,
      body: JSON.stringify({ messageIds: ['wamid.first-message-001', 'wamid.second-message-002'] })
    });
    assert.equal(batchResponse.status, 200);
    const batch = await batchResponse.json();
    assert.equal(batch.surveyDraft.sourceMessageCount, 2);
    assert.match(JSON.stringify(providerRequest.body.input), /The freezer is 300 watts, used 8 hours daily and 4 hours on backup/);
    assert.match(JSON.stringify(providerRequest.body.input), /Two freezers, one TV and three lamps/);
    inboxResponse = await fetch(`${url}/api/whatsapp/inbox`, { headers: cookie });
    inbox = await inboxResponse.json();
    assert.equal(inbox.aiConsentAccepted, true);
    const firstMessage = inbox.messages.find(item => item.id === 'wamid.first-message-001');
    assert.equal(firstMessage.surveyDraft.draft.customerName, 'Amina Yusuf');
    assert.equal(firstMessage.surveyDraft.wattageDefaults[0].sourceProjectName, 'Command Review Project');
    assert.equal(firstMessage.surveyDraft.sourceMessageCount, 2);

    const stopMessage = await postWebhook(makePayload('wamid.optout-stop-001', verifiedPhone.slice(1), '1234567890', 'STOP'));
    assert.equal(stopMessage.status, 200);
    inboxResponse = await fetch(`${url}/api/whatsapp/inbox`, { headers: cookie });
    inbox = await inboxResponse.json();
    assert.equal(inbox.aiConsentAccepted, false, 'STOP revokes WhatsApp AI processing consent');
    assert.equal(inbox.messages.length, 2, 'the opt-out command is not kept as a survey message');
    assert.equal(inbox.messages.find(item => item.id === 'wamid.first-message-001').surveyDraft, null, 'STOP removes any previously saved AI draft');

    const renewConsentResponse = await fetch(`${url}/api/whatsapp/ai-consent`, {
      method: 'POST', headers: requestHeaders, body: JSON.stringify({ accepted: true })
    });
    assert.equal(renewConsentResponse.status, 200);
    const reprepareResponse = await fetch(preparePath, { method: 'POST', headers: requestHeaders, body: '{}' });
    assert.equal(reprepareResponse.status, 200);
    const revokeResponse = await fetch(`${url}/api/whatsapp/ai-consent`, {
      method: 'POST', headers: requestHeaders, body: JSON.stringify({ accepted: false })
    });
    assert.equal(revokeResponse.status, 200);
    inboxResponse = await fetch(`${url}/api/whatsapp/inbox`, { headers: cookie });
    inbox = await inboxResponse.json();
    assert.equal(inbox.aiConsentAccepted, false);
    assert.equal(inbox.messages.find(item => item.id === 'wamid.first-message-001').surveyDraft, null);
    assert.equal(inbox.messages.find(item => item.id === 'wamid.first-message-001').commandDraft, null, 'revoking consent removes saved command proposals');

    const repliesBeforeUnverified = outboundReplyCount;
    const unverified = await postWebhook(makePayload('wamid.unverified-001', '2348010000000'));
    assert.equal(unverified.status, 200);
    assert.equal(outboundReplyCount, repliesBeforeUnverified + 1, 'an unmatched sender receives a safe setup instruction instead of silence');
    assert.match(outboundTexts.at(-1), /could not match this WhatsApp number to a verified Sunwise installer account/i);
    assert.equal((await postWebhook(makePayload('wamid.unverified-001', '2348010000000'))).status, 200);
    assert.equal(outboundReplyCount, repliesBeforeUnverified + 1, 'Meta retries do not send duplicate unmatched replies');
    const wrongPhoneId = await postWebhook(makePayload('wamid.wrong-phone-id', verifiedPhone.slice(1), '8888888888'));
    assert.equal(wrongPhoneId.status, 200);
    inboxResponse = await fetch(`${url}/api/whatsapp/inbox`, { headers: cookie });
    inbox = await inboxResponse.json();
    assert.equal(inbox.messages.length, 2);

    const reviewResponse = await fetch(`${url}/api/whatsapp/inbox/wamid.first-message-001/review`, {
      method: 'POST', headers: { ...cookie, Origin: url, 'Content-Type': 'application/json' }, body: '{}'
    });
    assert.equal(reviewResponse.status, 200);
    inboxResponse = await fetch(`${url}/api/whatsapp/inbox`, { headers: cookie });
    inbox = await inboxResponse.json();
    assert.equal(inbox.messages.find(item => item.id === 'wamid.first-message-001').status, 'reviewed');
    assert.equal((await fetch(`${url}/api/whatsapp/inbox`, { headers: { Cookie: 'sunwise_session=wrong' } })).status, 401);

    failNextWhatsAppReply = true;
    const failedReply = await postWebhook(makePayload('wamid.failed-reply-001', verifiedPhone.slice(1), '1234567890', 'A new survey message'));
    assert.equal(failedReply.status, 200);
    inboxResponse = await fetch(`${url}/api/whatsapp/inbox`, { headers: cookie });
    inbox = await inboxResponse.json();
    const sendErrorMessage = inbox.messages.find(item => item.id === 'wamid.failed-reply-001');
    assert.equal(sendErrorMessage.acknowledgementStatus, 'failed', 'failed acknowledgement sends are visible in the inbox');
    assert.equal(sendErrorMessage.canRetryAcknowledgement, false, 'an ambiguous send API error cannot be retried because it may have been delivered');

    sendEarlyFailureCallback = true;
    const providerFailedReply = await postWebhook(makePayload('wamid.provider-failed-001', verifiedPhone.slice(1), '1234567890', 'A project update'));
    assert.equal(providerFailedReply.status, 200);
    inboxResponse = await fetch(`${url}/api/whatsapp/inbox`, { headers: cookie });
    inbox = await inboxResponse.json();
    const providerFailedMessage = inbox.messages.find(item => item.id === 'wamid.provider-failed-001');
    assert.equal(providerFailedMessage.acknowledgementStatus, 'failed', 'an early signed Meta failure is linked to its outbound reply');
    assert.equal(providerFailedMessage.canRetryAcknowledgement, true, 'only an explicit provider failure enables one retry');

    const retryUrl = `${url}/api/whatsapp/inbox/wamid.provider-failed-001/retry-acknowledgement`;
    const retriesBefore = outboundReplyCount;
    const retried = await fetch(retryUrl, { method: 'POST', headers: { ...cookie, Origin: url } });
    assert.equal(retried.status, 200);
    assert.deepEqual(await retried.json(), { ok: true, status: 'accepted' });
    inboxResponse = await fetch(`${url}/api/whatsapp/inbox`, { headers: cookie });
    inbox = await inboxResponse.json();
    const retriedMessage = inbox.messages.find(item => item.id === 'wamid.provider-failed-001');
    assert.equal(retriedMessage.acknowledgementStatus, 'accepted');
    assert.equal(retriedMessage.canRetryAcknowledgement, false, 'the retry action is removed after the single attempt');
    assert.equal(outboundReplyCount, retriesBefore + 1);
    assert.equal((await fetch(retryUrl, { method: 'POST', headers: { ...cookie, Origin: url } })).status, 409, 'replaying the retry request does not send a duplicate');
    assert.equal(outboundReplyCount, retriesBefore + 1, 'a replay does not reach the WhatsApp provider');

    const renewedConsent = await fetch(`${url}/api/whatsapp/ai-consent`, {
      method: 'POST', headers: requestHeaders, body: JSON.stringify({ accepted: true })
    });
    assert.equal(renewedConsent.status, 200);
    generatedCommand = {
      answer: 'I prepared an inventory draft using the details in your message. Nothing has been saved.',
      actions: [{
        type: 'prepare_inventory_item', projectId: null, view: null, label: 'Review inventory item',
        edits: null, profileField: null, profileValue: null,
        inventoryItem: { category: 'Battery', brand: 'Example', name: '5 kWh module', spec: null, dimension: null, capacity: 5, unit: 'kWh', warrantyYears: null, price: null, stock: null }
      }]
    };
    const inventoryMessage = await postWebhook(makePayload('wamid.inventory-item-002', verifiedPhone.slice(1), '1234567890', 'Add a 5 kWh battery module to my inventory.'));
    assert.equal(inventoryMessage.status, 200);
    const inventoryCommandPath = `${url}/api/whatsapp/inbox/wamid.inventory-item-002/prepare-command`;
    const inventoryCommandResponse = await fetch(inventoryCommandPath, { method: 'POST', headers: requestHeaders, body: '{}' });
    assert.equal(inventoryCommandResponse.status, 200);
    const inventoryCommand = await inventoryCommandResponse.json();
    assert.equal(inventoryCommand.commandDraft.action.type, 'prepare_inventory_item');
    assert.equal(Object.hasOwn(inventoryCommand.commandDraft.action, 'proposalId'), false, 'inventory proposal token remains server-side');
    const inventoryProposalPath = `${url}/api/whatsapp/inbox/wamid.inventory-item-002/command-proposals/redeem`;
    const inventoryProposalResponse = await fetch(inventoryProposalPath, { method: 'POST', headers: requestHeaders, body: '{}' });
    assert.equal(inventoryProposalResponse.status, 200);
    const inventoryProposal = await inventoryProposalResponse.json();
    assert.equal(inventoryProposal.kind, 'inventory_item');
    assert.deepEqual(inventoryProposal.item, { category: 'Battery', brand: 'Example', name: '5 kWh module', spec: null, dimension: null, capacity: 5, unit: 'kWh', warrantyYears: null, price: null, stock: 'On order' });
    assert.equal(Object.hasOwn(inventoryProposal.item, 'cost'), false, 'private purchase cost is never proposed by the AI');
    assert.equal((await fetch(inventoryProposalPath, { method: 'POST', headers: requestHeaders, body: '{}' })).status, 410, 'inventory proposals are single-use');
    const inventoryAfterProposal = await fetch(`${url}/api/workspace`, { headers: cookie }).then(response => response.json());
    assert.equal(inventoryAfterProposal.workspace.catalog.some(item => item.name === '5 kWh module'), false, 'opening the proposal never saves an inventory item');

    generatedCommand = {
      answer: 'I can open the exact inventory item so you can approve a manufacturer datasheet search.',
      actions: [{
        type: 'open_datasheet_lookup', projectId: null, view: 'catalog', label: 'Review datasheet lookup',
        edits: null, profileField: null, profileValue: null, inventoryItem: null, catalogId: 'catalog-inverter-001'
      }]
    };
    assert.equal((await postWebhook(makePayload('wamid.datasheet-lookup-003', verifiedPhone.slice(1), '1234567890', 'Find the manufacturer datasheet for my 1 kVA inverter'))).status, 200);
    const datasheetCommand = await fetch(`${url}/api/whatsapp/inbox/wamid.datasheet-lookup-003/prepare-command`, {
      method: 'POST', headers: requestHeaders, body: '{}'
    }).then(response => response.json());
    assert.equal(datasheetCommand.commandDraft.action.type, 'open_datasheet_lookup');
    assert.equal(datasheetCommand.commandDraft.action.catalogId, 'catalog-inverter-001', 'the response is bound to an exact known inventory row');
    assert.equal(datasheetCommand.commandDraft.action.view, 'catalog');
    const inboxWithDatasheetCommand = await fetch(`${url}/api/whatsapp/inbox`, { headers: cookie }).then(response => response.json());
    assert.equal(inboxWithDatasheetCommand.messages.find(item => item.id === 'wamid.datasheet-lookup-003').commandDraft.action.catalogId, 'catalog-inverter-001');

    generatedCommand.actions[0].catalogId = 'catalog-not-owned';
    assert.equal((await postWebhook(makePayload('wamid.datasheet-lookup-invalid-004', verifiedPhone.slice(1), '1234567890', 'Find a datasheet'))).status, 200);
    const rejectedDatasheetCommand = await fetch(`${url}/api/whatsapp/inbox/wamid.datasheet-lookup-invalid-004/prepare-command`, {
      method: 'POST', headers: requestHeaders, body: '{}'
    }).then(response => response.json());
    assert.equal(rejectedDatasheetCommand.commandDraft.action, null, 'unknown or cross-account catalog IDs are never exposed as actions');

    const inventoryChanges = { brand: null, name: null, spec: null, dimension: null, capacity: null, unit: null, warrantyYears: null, price: 125000, stock: null };
    generatedCommand = {
      answer: 'I prepared the selling price change for your review. Nothing has been saved.',
      actions: [{
        type: 'prepare_inventory_change', projectId: null, view: null, label: 'Review inventory change',
        edits: null, profileField: null, profileValue: null, inventoryItem: null,
        inventoryChanges, catalogId: 'catalog-inverter-001'
      }]
    };
    assert.equal((await postWebhook(makePayload('wamid.inventory-change-005', verifiedPhone.slice(1), '1234567890', 'Change my 1 kVA inverter selling price to 125000'))).status, 200);
    const inventoryChangeCommandResponse = await fetch(`${url}/api/whatsapp/inbox/wamid.inventory-change-005/prepare-command`, {
      method: 'POST', headers: requestHeaders, body: '{}'
    });
    assert.equal(inventoryChangeCommandResponse.status, 200);
    const inventoryChangeCommand = await inventoryChangeCommandResponse.json();
    assert.equal(inventoryChangeCommand.commandDraft.action.type, 'prepare_inventory_change');
    assert.equal(inventoryChangeCommand.commandDraft.action.catalogId, 'catalog-inverter-001');
    assert.equal(Object.hasOwn(inventoryChangeCommand.commandDraft.action, 'proposalId'), false, 'the proposal token remains server-side');
    const inboxWithInventoryChange = await fetch(`${url}/api/whatsapp/inbox`, { headers: cookie }).then(response => response.json());
    assert.equal(inboxWithInventoryChange.messages.find(item => item.id === 'wamid.inventory-change-005').commandDraft.action.catalogId, 'catalog-inverter-001');
    const inventoryChangePath = `${url}/api/whatsapp/inbox/wamid.inventory-change-005/command-proposals/redeem`;
    const inventoryChangeResponse = await fetch(inventoryChangePath, { method: 'POST', headers: requestHeaders, body: '{}' });
    assert.equal(inventoryChangeResponse.status, 200);
    const inventoryChange = await inventoryChangeResponse.json();
    assert.equal(inventoryChange.kind, 'inventory_change');
    assert.equal(inventoryChange.catalogId, 'catalog-inverter-001');
    assert.equal(inventoryChange.current.price, 100000);
    assert.deepEqual(inventoryChange.changes, { price: 125000 });
    assert.equal(Object.hasOwn(inventoryChange.current, 'cost'), false, 'private purchase cost is omitted from review data');
    assert.equal(Object.hasOwn(inventoryChange.changes, 'cost'), false, 'private purchase cost cannot be proposed');
    assert.equal((await fetch(inventoryChangePath, { method: 'POST', headers: requestHeaders, body: '{}' })).status, 410, 'replaying a proposal cannot reuse it');
    const unchangedInventory = await fetch(`${url}/api/workspace`, { headers: cookie }).then(response => response.json());
    assert.equal(unchangedInventory.workspace.catalog.find(item => item.id === 'catalog-inverter-001').price, 100000, 'reviewing never saves inventory changes');

    generatedCommand.actions[0].catalogId = 'catalog-not-owned';
    assert.equal((await postWebhook(makePayload('wamid.inventory-change-invalid-006', verifiedPhone.slice(1), '1234567890', 'Change an item price'))).status, 200);
    const invalidInventoryChange = await fetch(`${url}/api/whatsapp/inbox/wamid.inventory-change-invalid-006/prepare-command`, {
      method: 'POST', headers: requestHeaders, body: '{}'
    }).then(response => response.json());
    assert.equal(invalidInventoryChange.commandDraft.action, null, 'cross-account inventory IDs are rejected');

    generatedCommand = {
      answer: 'I prepared the delete confirmation for your review. Nothing has been removed.',
      actions: [{
        type: 'prepare_inventory_delete', projectId: null, view: null, label: 'Review inventory removal',
        edits: null, profileField: null, profileValue: null, inventoryItem: null, inventoryChanges: null, catalogId: 'catalog-inverter-001'
      }]
    };
    assert.equal((await postWebhook(makePayload('wamid.inventory-delete-007', verifiedPhone.slice(1), '1234567890', 'Remove my 1 kVA inverter from inventory'))).status, 200);
    const inventoryDeleteCommandResponse = await fetch(`${url}/api/whatsapp/inbox/wamid.inventory-delete-007/prepare-command`, {
      method: 'POST', headers: requestHeaders, body: '{}'
    });
    assert.equal(inventoryDeleteCommandResponse.status, 200);
    const inventoryDeleteCommand = await inventoryDeleteCommandResponse.json();
    assert.equal(inventoryDeleteCommand.commandDraft.action.type, 'prepare_inventory_delete');
    assert.equal(inventoryDeleteCommand.commandDraft.action.catalogId, 'catalog-inverter-001');
    const inboxWithInventoryDelete = await fetch(`${url}/api/whatsapp/inbox`, { headers: cookie }).then(response => response.json());
    assert.equal(inboxWithInventoryDelete.messages.find(item => item.id === 'wamid.inventory-delete-007').commandDraft.action.catalogId, 'catalog-inverter-001');
    const inventoryDeletePath = `${url}/api/whatsapp/inbox/wamid.inventory-delete-007/command-proposals/redeem`;
    const inventoryDeleteResponse = await fetch(inventoryDeletePath, { method: 'POST', headers: requestHeaders, body: '{}' });
    assert.equal(inventoryDeleteResponse.status, 200);
    const inventoryDelete = await inventoryDeleteResponse.json();
    assert.deepEqual(inventoryDelete, { kind: 'inventory_delete', catalogId: 'catalog-inverter-001', itemName: 'Test Brand 1 kVA inverter', category: 'Inverter' });
    assert.equal((await fetch(inventoryDeletePath, { method: 'POST', headers: requestHeaders, body: '{}' })).status, 410, 'delete-confirmation proposals are single-use');
    const inventoryAfterDeleteProposal = await fetch(`${url}/api/workspace`, { headers: cookie }).then(response => response.json());
    assert.equal(inventoryAfterDeleteProposal.workspace.catalog.some(item => item.id === 'catalog-inverter-001'), true, 'preparing delete confirmation never removes inventory');

    generatedCommand.actions[0].catalogId = 'catalog-not-owned';
    assert.equal((await postWebhook(makePayload('wamid.inventory-delete-invalid-008', verifiedPhone.slice(1), '1234567890', 'Remove an item'))).status, 200);
    const invalidInventoryDelete = await fetch(`${url}/api/whatsapp/inbox/wamid.inventory-delete-invalid-008/prepare-command`, {
      method: 'POST', headers: requestHeaders, body: '{}'
    }).then(response => response.json());
    assert.equal(invalidInventoryDelete.commandDraft.action, null, 'cross-account inventory IDs cannot create delete proposals');

    generatedCommand = {
      answer: 'I prepared a full invoice draft for review. Nothing has been issued or sent.',
      actions: [{
        type: 'prepare_invoice', projectId: 'project-command-001', view: null, label: 'Review invoice draft',
        edits: null, profileField: null, profileValue: null, inventoryItem: null, inventoryChanges: null, catalogId: null,
        invoiceRequest: { kind: 'full', amount: null, stage: null, dueDate: null }
      }]
    };
    assert.equal((await postWebhook(makePayload('wamid.invoice-full-009', verifiedPhone.slice(1), '1234567890', 'Create the full invoice for Command Review Project'))).status, 200);
    const fullInvoicePrepare = await fetch(`${url}/api/whatsapp/inbox/wamid.invoice-full-009/prepare-command`, {
      method: 'POST', headers: requestHeaders, body: JSON.stringify({ projectId: 'project-command-001' })
    });
    assert.equal(fullInvoicePrepare.status, 200);
    const fullInvoiceCommand = await fullInvoicePrepare.json();
    assert.equal(fullInvoiceCommand.commandDraft.action.type, 'prepare_invoice');
    assert.equal(Object.hasOwn(fullInvoiceCommand.commandDraft.action, 'invoiceRequest'), false, 'private invoice details stay in the server-side proposal');
    const fullInvoiceProposalPath = `${url}/api/whatsapp/inbox/wamid.invoice-full-009/command-proposals/redeem`;
    const fullInvoiceResponse = await fetch(fullInvoiceProposalPath, { method: 'POST', headers: requestHeaders, body: '{}' });
    assert.equal(fullInvoiceResponse.status, 200);
    assert.deepEqual(await fullInvoiceResponse.json(), {
      kind: 'invoice_draft', projectId: 'project-command-001', projectName: 'Command Review Project',
      invoiceKind: 'full', amount: 100000, total: 100000, remaining: 100000, stage: 'Project invoice', dueDate: null
    });
    assert.equal((await fetch(`${url}/api/workspace`, { headers: cookie }).then(response => response.json())).workspace.invoices.length, 0,
      'reviewing a full invoice proposal does not issue the invoice');
    assert.equal((await fetch(fullInvoiceProposalPath, { method: 'POST', headers: requestHeaders, body: '{}' })).status, 410, 'invoice proposals are single-use');

    generatedCommand = {
      answer: 'I prepared the staged invoice details you gave me for review. Nothing has been issued.',
      actions: [{
        type: 'prepare_invoice', projectId: 'project-command-001', view: null, label: 'Review invoice draft',
        edits: null, profileField: null, profileValue: null, inventoryItem: null, inventoryChanges: null, catalogId: null,
        invoiceRequest: { kind: 'staged', amount: 40000, stage: 'Equipment deposit', dueDate: '2027-01-20' }
      }]
    };
    assert.equal((await postWebhook(makePayload('wamid.invoice-stage-010', verifiedPhone.slice(1), '1234567890', 'Prepare a 40000 equipment deposit invoice due 2027-01-20 for Command Review Project'))).status, 200);
    const stagedInvoicePrepare = await fetch(`${url}/api/whatsapp/inbox/wamid.invoice-stage-010/prepare-command`, {
      method: 'POST', headers: requestHeaders, body: JSON.stringify({ projectId: 'project-command-001' })
    });
    assert.equal(stagedInvoicePrepare.status, 200);
    const stagedInvoiceCommand = await stagedInvoicePrepare.json();
    assert.equal(stagedInvoiceCommand.commandDraft.action.type, 'prepare_invoice');
    const stagedInvoicePath = `${url}/api/whatsapp/inbox/wamid.invoice-stage-010/command-proposals/redeem`;
    const stagedInvoiceResponse = await fetch(stagedInvoicePath, { method: 'POST', headers: requestHeaders, body: '{}' });
    assert.equal(stagedInvoiceResponse.status, 200);
    assert.deepEqual(await stagedInvoiceResponse.json(), {
      kind: 'invoice_draft', projectId: 'project-command-001', projectName: 'Command Review Project',
      invoiceKind: 'staged', amount: 40000, total: 100000, remaining: 100000, stage: 'Equipment deposit', dueDate: '2027-01-20'
    });
    assert.equal((await fetch(`${url}/api/workspace`, { headers: cookie }).then(response => response.json())).workspace.invoices.length, 0,
      'reviewing a staged invoice proposal does not issue the invoice');

    const enableAutomaticDrafts = await fetch(`${url}/api/whatsapp/auto-draft`, {
      method: 'POST', headers: requestHeaders, body: JSON.stringify({ enabled: true })
    });
    assert.equal(enableAutomaticDrafts.status, 200);
    assert.deepEqual(await enableAutomaticDrafts.json(), { ok: true, autoDraftEnabled: true });
    inboxResponse = await fetch(`${url}/api/whatsapp/inbox`, { headers: cookie });
    inbox = await inboxResponse.json();
    assert.equal(inbox.autoDraftAvailable, true);
    assert.equal(inbox.phoneLink, 'linked');
    assert.equal(inbox.autoDraftEnabled, true);

    const providerCallsBeforeGreeting = providerGenerationCount;
    const greetingMessageId = 'wamid.auto-survey-greeting-000';
    assert.equal((await postWebhook(makePayload(greetingMessageId, verifiedPhone.slice(1), '1234567890', 'Hello Sunwise'))).status, 200);
    const greetingResult = await readInboxUntil(greetingMessageId, item => item.acknowledgementStatus === 'accepted');
    assert.equal(greetingResult.message.autoSurveyDraft, null, 'greetings should not be sent to the survey extractor');
    assert.equal(greetingResult.message.surveyDraft, null);
    assert.equal(providerGenerationCount, providerCallsBeforeGreeting, 'greetings should not spend tokens on AI extraction');
    assert.match(outboundTexts.at(-1), /what would you like your solar system to power/i);
    assert.match(outboundTexts.at(-1), /say \*done\*/i);

    const loadsMessageId = 'wamid.auto-survey-loads-001';
    assert.equal((await postWebhook(makePayload(loadsMessageId, verifiedPhone.slice(1), '1234567890', 'Two freezers rated 200 W each, used 8 hours daily'))).status, 200);
    const loadsResult = await readInboxUntil(loadsMessageId, item => item.acknowledgementStatus === 'accepted');
    assert.equal(loadsResult.message.autoSurveyDraft, null, 'the intake collects details before starting extraction');
    assert.match(outboundTexts.at(-1), /which appliances must stay on/i);

    const backupMessageId = 'wamid.auto-survey-backup-002';
    assert.equal((await postWebhook(makePayload(backupMessageId, verifiedPhone.slice(1), '1234567890', 'Keep the freezers and TV on for 6 hours'))).status, 200);
    const backupResult = await readInboxUntil(backupMessageId, item => item.acknowledgementStatus === 'accepted');
    assert.equal(backupResult.message.autoSurveyDraft, null, 'backup details advance the intake without creating a draft yet');
    assert.match(outboundTexts.at(-1), /what city and state is the site in/i);

    const locationMessageId = 'wamid.auto-survey-location-003';
    assert.equal((await postWebhook(makePayload(locationMessageId, verifiedPhone.slice(1), '1234567890', 'Somewhere in the southwest'))).status, 200);
    const locationResult = await readInboxUntil(locationMessageId, item => item.acknowledgementStatus === 'accepted');
    assert.equal(locationResult.message.autoSurveyDraft, null, 'location advances to a separate customer-details step');
    assert.match(outboundTexts.at(-1), /customer.?s name, phone number, and area together in one message/i);

    const customerDetailsMessageId = 'wamid.auto-survey-customer-004';
    const automaticMessageId = customerDetailsMessageId;
    sendEarlySurveyDeliveryCallback = true;
    const incompleteCustomerDetailsMessageId = 'wamid.auto-survey-customer-incomplete-003';
    assert.equal((await postWebhook(makePayload(incompleteCustomerDetailsMessageId, verifiedPhone.slice(1), '1234567890', 'Amina Yusuf, +2348031234567'))).status, 200);
    const incompleteCustomerDetails = await readInboxUntil(incompleteCustomerDetailsMessageId, item => item.acknowledgementStatus === 'accepted');
    assert.equal(incompleteCustomerDetails.message.autoSurveyDraft, null, 'an incomplete customer detail reply must not queue a survey draft');
    assert.match(outboundTexts.at(-1), /customer.?s name, phone number, and area together in one message/i);

    assert.equal((await postWebhook(makePayload(customerDetailsMessageId, verifiedPhone.slice(1), '1234567890', 'Amina Yusuf, +2348010001122, 10 Test Road'))).status, 200);
    const automaticResult = await readInboxUntil(customerDetailsMessageId, item => ['complete', 'failed'].includes(item.autoSurveyDraft?.status));
    assert.equal(automaticResult.message.autoSurveyDraft.status, 'complete', JSON.stringify(automaticResult.message.autoSurveyDraft));
    assert.equal(automaticResult.message.surveyDraft.sourceMessageCount, 3);
    assert.equal(automaticResult.message.autoSurveyDraft.replyStatus, 'delivered', 'early Meta delivery status is applied to the automatic review link');
    assert.equal(Object.hasOwn(automaticResult.message.surveyDraft.draft, 'price'), false);
    const extractedConversation = JSON.stringify(providerRequest.body.input);
    assert.match(extractedConversation, /Two freezers rated 200 W each, used 8 hours daily/);
    assert.match(extractedConversation, /Keep the freezers and TV on for 6 hours/);
    assert.match(extractedConversation, /Somewhere in the southwest/);
    assert.doesNotMatch(extractedConversation, /Amina Yusuf|\+2348010001122|10 Test Road/, 'customer details are not sent to AI sizing extraction');
    const surveyReviewReply = outboundTexts.find(text => text.includes(`${url}/workspace#whatsapp-draft=${automaticMessageId}`));
    assert.ok(surveyReviewReply);
    assert.match(surveyReviewReply, /backup hours/);
    const quoteMessage = (number, body) => postWebhook(makePayload(`wamid.guided-quotation-${number}`, verifiedPhone.slice(1), '1234567890', body));
    const callsBeforeAnswer = providerGenerationCount;
    assert.equal((await quoteMessage(11, 'about six hours for both')).status, 200);
    await readInboxUntil('wamid.guided-quotation-11', item => item.autoSurveyDraft?.status === 'complete');
    assert.equal(providerGenerationCount, callsBeforeAnswer + 1);
    assert.match(JSON.stringify(providerRequest.body.input), /pendingQuestion.*backupHours/);
    assert.match(outboundTexts.at(-1), /Which Nigerian state/);
    assert.equal((await quoteMessage(12, 'Change')).status, 200);
    assert.match(outboundTexts.at(-1), /What would you like to change/);
    assert.equal((await quoteMessage(13, 'Lagos')).status, 200);
    assert.equal(providerGenerationCount, callsBeforeAnswer + 1, 'bare Change and a recognized state do not call the AI provider');
    const sizedReply = outboundTexts.at(-1);
    assert.match(sizedReply, /Preliminary sizing:/);
    assert.match(sizedReply, /installer review required/i);
    assert.match(sizedReply, /Solar target: .* kWp/);
    assert.match(sizedReply, /Daily energy: .* kWh\/day/);
    assert.match(sizedReply, /Backup energy: .* kWh/);
    assert.match(sizedReply, /6 h backup/);
    assert.ok(sizedReply.includes(`Open survey in Sunwise: ${url}/workspace#whatsapp-draft=wamid.guided-quotation-13`));
    const linkedSurvey = await readInboxUntil('wamid.guided-quotation-13', item => item.surveyDraft?.sizing != null);
    assert.equal(linkedSurvey.message.surveyDraft.draft.state, 'LAGOS');
    assert.equal(linkedSurvey.message.surveyDraft.draft.appliances[0].backupHours, 6);
    assert.match(sizedReply, /Selected panels: 2\.75 kWp/);
    assert.match(sizedReply, /What is the selling price per unit for item 3, Panel 550 W/);
    assert.doesNotMatch(sizedReply, /78,000|APPROVE QUOTE/, 'missing sell prices must not be filled from purchase costs');
    assert.equal((await quoteMessage(1, 'Approve quote')).status, 200);
    assert.equal(outboundDocuments.length, 0, 'an incomplete price cannot be approved');
    assert.equal((await quoteMessage(2, '₦85,000')).status, 200);
    assert.match(outboundTexts.at(-1), /One-way cable lengths/);
    assert.equal((await quoteMessage(14, '2m, 15m, 5m, 8m')).status, 200);
    assert.match(outboundTexts.at(-1), /AC input 5 m.*AC output 8 m/);
    assert.match(outboundTexts.at(-1), /EQUIPMENT ONLY/);
    assert.equal((await quoteMessage(3, 'Equipment only')).status, 200);
    const staleRef = outboundTexts.at(-1).match(/APPROVE QUOTE (Q-[A-F0-9]{10}-\d+)/)[1];
    assert.match(outboundTexts.at(-1), /Total: NGN /, 'signed-off scope opens review of the priced lines');
    assert.equal((await quoteMessage(4, 'Change use the freezers for 7 hours a day')).status, 200);
    const changed = await readInboxUntil('wamid.guided-quotation-4', item => item.autoSurveyDraft?.status === 'complete');
    assert.equal(changed.message.surveyDraft.sizing.energy, 2.8);
    assert.doesNotMatch(JSON.stringify(providerRequest.body.input), /Amina Yusuf|10 Test Road/, 'customer details are excluded from correction requests');
    assert.match(outboundTexts.at(-1), /2\.8 kWh\/day/);
    assert.match(outboundTexts.at(-1), /EQUIPMENT ONLY/, 'the missing price was retained for the same panel on revision');
    assert.equal((await quoteMessage(7, 'SITE DETAILS ac voltage=230; ac phases=1; ac max load=16; ac fault=3; ac max breaker=25; ac poles=2')).status, 200);
    assert.match(outboundTexts.at(-1), /What is the selling price per unit for item 4, AC output · AC Breaker 20 A/);
    assert.equal((await quoteMessage(9, '25,000')).status, 200);
    assert.equal((await quoteMessage(10, 'Confirm scope')).status, 200);
    const ref = outboundTexts.at(-1).match(/APPROVE QUOTE (Q-[A-F0-9]{10}-\d+)/)[1];
    assert.notEqual(ref, staleRef);
    assert.equal((await fetch(`${url}/api/whatsapp/quotation/${ref}.pdf`, { headers: cookie })).status, 404, 'PDF is unavailable before approval');
    assert.equal((await quoteMessage(8, `Approve quote ${staleRef}`)).status, 200);
    assert.equal(outboundDocuments.length, 0, 'approval must identify the exact review revision');
    assert.equal((await quoteMessage(5, `Approve quote ${ref}`)).status, 200);
    assert.equal(outboundDocuments.length, 0, 'the installer review must precede PDF approval');
    assert.match(outboundTexts.at(-1), /confirm the installer review/i);
    const reviewWorkspace = await fetch(`${url}/api/workspace`, { headers: cookie }).then(response => response.json());
    const reviewWrite = await fetch(`${url}/api/projects/${linkedSurvey.message.surveyDraft.projectId}/quote-review`, {
      method: 'POST', headers: requestHeaders, body: JSON.stringify({ baseVersion: reviewWorkspace.version })
    });
    assert.equal(reviewWrite.status, 200, await reviewWrite.text());
    assert.equal((await quoteMessage(15, `Approve quote ${ref}`)).status, 200);
    assert.equal(mediaUploads, 1);
    assert.equal(outboundDocuments.length, 1);
    assert.equal(outboundDocuments[0].to, verifiedPhone.slice(1));
    assert.notEqual(outboundDocuments[0].to, '2348010001122');
    assert.equal(outboundDocuments[0].document.filename, `Sunwise-${ref}.pdf`);
    const pdfPath = `${url}/api/whatsapp/quotation/${ref}.pdf`;
    const pdfResponse = await fetch(pdfPath, { headers: cookie });
    assert.equal(pdfResponse.status, 200);
    const pdf = await PDFDocument.load(await pdfResponse.arrayBuffer());
    assert.equal(pdf.getTitle(), `Quotation ${ref}`);
    assert.equal((await fetch(pdfPath)).status, 401);
    assert.equal((await quoteMessage(5, `Approve quote ${ref}`)).status, 200);
    assert.equal((await quoteMessage(6, `Approve quote ${ref}`)).status, 200);
    assert.equal(outboundDocuments.length, 1, 'an approved revision cannot be sent a second time');
    const quoteWorkspace = await fetch(`${url}/api/workspace`, { headers: cookie }).then(response => response.json());
    assert.equal(quoteWorkspace.workspace.catalog.find(item => item.id === 'catalog-whatsapp-panel').price, 0);
    assert.equal(quoteWorkspace.workspace.catalog.find(item => item.id === 'catalog-whatsapp-breaker').price, 0);
    assert.equal(quoteWorkspace.workspace.projects.length, 2);
    const saved = quoteWorkspace.workspace.projects.find(p => p.id === linkedSurvey.message.surveyDraft.projectId);
    assert.equal(saved.customer, 'Amina Yusuf');
    assert.equal(saved.design.energy, 2.8);
    assert.equal(saved.items.find(item => item.category === 'Solar panel').price, 85000);
    assert.equal(saved.status, 'Quote ready');
    assert.equal(saved.design.installation.acInputCableRunM, 5);
    assert.equal(saved.design.installation.acCableRunM, 8);
    assert.equal(quoteWorkspace.workspace.invoices.length, 0);

    assert.equal(saved.backupWindow, null);
    // The command-review fixture predates sizing and has no peak sun-hours value.
    // Supply one so the workspace save can exercise the WhatsApp project regression.
    for (const project of quoteWorkspace.workspace.projects) {
      if (project !== saved) project.psh = saved.psh;
    }
    const saveWorkspace = baseVersion => fetch(`${url}/api/workspace`, {
      method: 'PUT', headers: requestHeaders,
      body: JSON.stringify({ workspace: quoteWorkspace.workspace, baseVersion })
    });
    // Reproduce a quote edit made against a project saved by the older WhatsApp flow.
    saved.backupWindow = { start: null, end: null };
    saved.items[0].price += 1000;
    let response = await saveWorkspace(quoteWorkspace.version);
    assert.equal(response.status, 200, await response.text());
    const updatedWorkspace = await fetch(`${url}/api/workspace`, { headers: cookie }).then(result => result.json());
    const updatedProject = updatedWorkspace.workspace.projects.find(p => p.id === saved.id);
    assert.equal(updatedProject.items[0].price, saved.items[0].price);
    assert.equal(updatedProject.backupWindow, null);
    assert.deepEqual(updatedProject.designAssumptions.backupWindow, { start: 0, end: 24 });
    assert.equal(updatedProject.appliances[0].backupHours, saved.appliances[0].backupHours);

    saved.backupWindow = { start: 22, end: 6 };
    response = await saveWorkspace(updatedWorkspace.version);
    assert.equal(response.status, 200, await response.text());
    const overnightWorkspace = await fetch(`${url}/api/workspace`, { headers: cookie }).then(result => result.json());
    assert.deepEqual(overnightWorkspace.workspace.projects.find(p => p.id === saved.id).designAssumptions.backupWindow,
      { start: 22, end: 6 });

    saved.backupWindow = { start: 25, end: 6 };
    response = await saveWorkspace(overnightWorkspace.version);
    assert.equal(response.status, 422);
    assert.match((await response.json()).error, /window.start/);


    failNextSurveyReply = true;
    const freshMessage = await postWebhook(makePayload('wamid.second-guided-quote-greeting', verifiedPhone.slice(1), '1234567890', 'Hi'));
    assert.equal(freshMessage.status, 200);
    assert.equal((await postWebhook(makePayload('wamid.second-guided-quote-load', verifiedPhone.slice(1), '1234567890', 'One freezer'))).status, 200);
    const ambiguousMessageId = 'wamid.auto-survey-ambiguous-002';
    assert.equal((await postWebhook(makePayload(ambiguousMessageId, verifiedPhone.slice(1), '1234567890', 'Done'))).status, 200);
    const ambiguousResult = await readInboxUntil(ambiguousMessageId, item => item.autoSurveyDraft?.status === 'complete');
    assert.equal(ambiguousResult.message.autoSurveyDraft.replyStatus, 'unknown');
    assert.equal(outboundTexts.filter(text => text.includes(`/workspace#whatsapp-draft=${ambiguousMessageId}`)).length, 1,
      'an ambiguous outbound result is recorded and is not automatically retried');

    const disableAutomaticDrafts = await fetch(`${url}/api/whatsapp/auto-draft`, {
      method: 'POST', headers: requestHeaders, body: JSON.stringify({ enabled: false })
    });
    assert.equal(disableAutomaticDrafts.status, 200);
    assert.deepEqual(await disableAutomaticDrafts.json(), { ok: true, autoDraftEnabled: false });
    const manualOnlyMessageId = 'wamid.auto-survey-disabled-003';
    assert.equal((await postWebhook(makePayload(manualOnlyMessageId, verifiedPhone.slice(1), '1234567890', 'One television'))).status, 200);
    const manualOnly = await readInboxUntil(manualOnlyMessageId, item => item.acknowledgementStatus === 'accepted');
    assert.equal(manualOnly.message.autoSurveyDraft, null, 'turning automatic mode off leaves later messages in manual review');
    assert.equal(manualOnly.message.surveyDraft, null);
  } finally {
    child.kill();
    fs.rmSync(dataDir, { recursive: true, force: true });
    await new Promise(resolve => aiMock.close(resolve));
    await new Promise(resolve => whatsappMock.close(resolve));
  }
});
