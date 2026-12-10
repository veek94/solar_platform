const assert = require('node:assert/strict');
const { createHmac } = require('node:crypto');
const { spawn } = require('node:child_process');
const { once } = require('node:events');
const fs = require('node:fs/promises');
const http = require('node:http');
const os = require('node:os');
const path = require('node:path');
const { test } = require('node:test');
const { setTimeout: delay } = require('node:timers/promises');

async function listen(handler) {
  const server = http.createServer(handler);
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  return server;
}

async function until(read) {
  for (let attempt = 0; attempt < 100; attempt++) {
    const value = await read();
    if (value) return value;
    await delay(80);
  }
  assert.fail('Timed out waiting for the expected result');
}

test('signed WhatsApp survey creates a private quote draft and replies once to the verified sender', { timeout: 45_000 }, async t => {
  const phone = '2348010000005';
  const phoneId = '128800042';
  const secret = 'whatsapp-local-test-app-secret';
  const verify = 'whatsapp-local-test-verify-token';
  const access = 'whatsapp-local-test-access-token';
  const graphPath = '/v24.0/' + phoneId + '/messages';
  const aiCalls = [];
  const replies = [];
  let code;
  const surveyText = 'Commercial Yaba studio, Lagos. Backup from 18:00 to 02:00. One 100 W fan runs 6 h daily and 4 h on backup.';
  const survey = {
    name: 'Studio acceptance test', city: 'Yaba', state: 'Lagos', type: 'Commercial',
    backupStart: 18, backupEnd: 2,
    appliances: [{ name: 'Fan', qty: 1, watts: 100, hours: 6, backupHours: 4 }]
  };
  const provider = await listen(async (req, res) => {
    const bytes = [];
    for await (const chunk of req) bytes.push(chunk);
    const body = JSON.parse(Buffer.concat(bytes));
    let response;
    if (req.url === '/api/v1/messages/send') {
      code = body.body.match(/code is (\d{6})/)?.[1];
      response = { status: 'accepted', reference: 'sms-local-test' };
    } else if (req.url === '/responses') {
      aiCalls.push(body);
      const extraction = body.input[0].content === 'Missing watts'
        ? { ...survey, appliances: [{ ...survey.appliances[0], watts: null }] }
        : survey;
      response = { output_text: JSON.stringify(extraction) };
    } else if (req.method === 'POST' && req.url === graphPath) {
      replies.push({ body, authorization: req.headers.authorization });
      response = { messaging_product: 'whatsapp', messages: [{ id: 'wamid.outbound' + replies.length }] };
    } else {
      res.writeHead(404).end('{}');
      return;
    }
    res.writeHead(200, { 'Content-Type': 'application/json' }).end(JSON.stringify(response));
  });
  t.after(() => new Promise(resolve => { provider.closeAllConnections(); provider.close(resolve); }));
  const providerOrigin = 'http://127.0.0.1:' + provider.address().port;
  const reserved = await listen();
  const port = reserved.address().port;
  await new Promise(resolve => reserved.close(resolve));
  const origin = 'http://127.0.0.1:' + port;
  const dataDir = await fs.mkdtemp(path.join(os.tmpdir(), 'sunwise-whatsapp-test-'));
  let stderr = '';
  const child = spawn(process.execPath, ['server.js'], {
    cwd: path.resolve(__dirname, '..'),
    env: {
      ...process.env, NODE_ENV: 'test', HOST: '127.0.0.1', PORT: String(port), STORAGE_BACKEND: 'file',
      DATA_DIR: dataDir, PUBLIC_ORIGIN: origin, DATA_ENCRYPTION_KEY: '',
      OPENAI_API_KEY: 'openai-test', OPENAI_TEST_ENDPOINT: providerOrigin + '/responses',
      MESSAGING_NG_PUBLIC_KEY: 'sms-public', MESSAGING_NG_SECRET_KEY: 'sms-secret',
      MESSAGING_NG_SENDER_ID: 'Sunwise', MESSAGING_NG_TEST_BASE_URL: providerOrigin + '/api/v1',
      WHATSAPP_APP_SECRET: secret, WHATSAPP_VERIFY_TOKEN: verify, WHATSAPP_ACCESS_TOKEN: access,
      WHATSAPP_GRAPH_VERSION: 'v24.0', WHATSAPP_PHONE_NUMBER_ID: phoneId,
      WHATSAPP_BUSINESS_NUMBER: '2348010000006', WHATSAPP_TEST_GRAPH_ORIGIN: providerOrigin, AI_CALLS_HOURLY_LIMIT: '10'
    },
    stdio: ['ignore', 'ignore', 'pipe']
  });
  child.stderr.on('data', chunk => { stderr += chunk; });
  t.after(async () => {
    if (child.exitCode === null && child.signalCode === null) {
      const exit = once(child, 'exit');
      child.kill();
      await exit;
    }
    await fs.rm(dataDir, { recursive: true, force: true });
  });
  await until(async () => {
    if (child.exitCode !== null) assert.fail('Sunwise exited: ' + stderr);
    return (await fetch(origin + '/healthz').catch(() => null))?.ok;
  });

  async function api(pathname, options = {}) {
    const { method = 'GET', cookie = '', body } = options;
    const response = await fetch(origin + pathname, {
      method, headers: { Cookie: cookie, ...(body && { Origin: origin, 'Content-Type': 'application/json' }) },
      body: body && JSON.stringify(body)
    });
    return { response, result: await response.json() };
  }

  async function register(name) {
    const { response, result } = await api('/api/register', {
      method: 'POST', body: { name, email: name + '@example.test', password: 'Local-WhatsApp-test-4567' }
    });
    assert.equal(response.status, 201, JSON.stringify(result));
    return response.headers.get('set-cookie').split(';')[0];
  }

  function incoming(id, from = phone, text = surveyText, target = phoneId, sentAt = Date.now()) {
    return { object: 'whatsapp_business_account', entry: [{ changes: [{ field: 'messages', value: {
      messaging_product: 'whatsapp', metadata: { phone_number_id: target },
      messages: [{ from, id: 'wamid.' + id, type: 'text', timestamp: String(Math.floor(sentAt / 1000)), text: { body: text } }]
    } }] }] };
  }

  async function notify(payload, signed = true) {
    const raw = JSON.stringify(payload);
    const digest = createHmac('sha256', signed ? secret : 'wrong-key').update(raw).digest('hex');
    return fetch(origin + '/api/whatsapp/webhook', {
      method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Hub-Signature-256': 'sha256=' + digest },
      body: raw
    });
  }

  const verifyUrl = origin + '/api/whatsapp/webhook?hub.mode=subscribe&hub.challenge=8765&hub.verify_token=';
  const handshake = await fetch(verifyUrl + verify);
  assert.equal(handshake.status, 200);
  assert.equal(await handshake.text(), '8765');
  assert.equal((await fetch(verifyUrl + 'wrong-token')).status, 403);
  assert.equal((await notify(incoming('badSignature'), false)).status, 403);
  assert.equal((await notify(incoming('unlinked'))).status, 200);

  const own = await register('WhatsAppOwner');
  const other = await register('WhatsAppOther');
  const configure = (cookie, enabled) => api('/api/copilot/whatsapp', { method: 'POST', cookie, body: { enabled } });
  assert.equal((await configure('', true)).response.status, 401);
  assert.equal((await configure(own, true)).response.status, 403);
  for (const cookie of [own, other]) {
    const consent = await api('/api/copilot/consent', { method: 'POST', cookie, body: { accepted: true } });
    assert.equal(consent.response.status, 200);
  }
  assert.equal((await configure(own, true)).response.status, 409);

  for (const cookie of [own, other]) {
    const requested = await api('/api/account/verification/phone/request', { method: 'POST', cookie, body: { phone: '+' + phone } });
    assert.equal(requested.response.status, 200, JSON.stringify(requested.result));
    assert.match(code, /^\d{6}$/);
    const confirmed = await api('/api/account/verification/phone/confirm', { method: 'POST', cookie, body: { code } });
    assert.equal(confirmed.response.status, 200, JSON.stringify(confirmed.result));
    assert.equal(confirmed.result.contactVerification.phoneVerified, true);
    const linked = await configure(cookie, true);
    assert.equal(linked.response.status, cookie === own ? 200 : 409);
    if (cookie === own) assert.equal(linked.result.enabled, true);
  }

  const original = (await api('/api/workspace', { cookie: own })).result;
  assert.equal((await notify(incoming('wrongPhoneId', phone, surveyText, '199991'))).status, 200);
  assert.equal((await notify(incoming('notOurInstaller', '2348010000007'))).status, 200);
  assert.equal((await notify(incoming('expired', phone, surveyText, phoneId, Date.now() - 25 * 60 * 60 * 1000))).status, 200);
  const message = incoming('surveyDelivery');
  const duplicates = await Promise.all([notify(message), notify(message)]);
  assert.deepEqual(duplicates.map(response => response.status), [200, 200]);
  const reply = await until(() => replies[0]);
  assert.equal(reply.authorization, 'Bearer ' + access);
  assert.equal(reply.body.messaging_product, 'whatsapp');
  assert.equal(reply.body.to, phone);
  assert.equal(reply.body.context.message_id, 'wamid.surveyDelivery');
  assert.equal(reply.body.text.preview_url, false);
  assert.match(reply.body.text.body, /Draft estimate for Studio acceptance test/);
  const url = new URL(reply.body.text.body.match(/http\S+$/)[0]);
  assert.equal(url.origin, origin);
  assert.equal(url.pathname, '/workspace');
  const id = url.hash.match(/^#survey-draft=([a-f0-9-]{36})$/)?.[1];
  assert.ok(id);
  const workspacePage = await fetch(url);
  assert.equal(workspacePage.status, 200);
  assert.match(await workspacePage.text(), /agent-survey-review\.js/);
  const draftApi = '/api/copilot/survey-drafts/' + id;
  assert.equal((await api(draftApi)).response.status, 401);
  assert.equal((await api(draftApi, { cookie: other })).response.status, 404);
  const { result: draft } = await api(draftApi, { cookie: own });
  assert.equal(draft.id, id);
  assert.equal(draft.design.assumptionsSnapshot.backupWindow.start, 18);
  const listed = await api('/api/copilot/survey-drafts', { cookie: own });
  assert.deepEqual(listed.result.drafts, [{ name: draft.survey.name, city: draft.survey.city, reviewPath: draft.reviewPath }]);
  assert.deepEqual((await api('/api/copilot/survey-drafts', { cookie: other })).result.drafts, []);
  assert.deepEqual((await api('/api/workspace', { cookie: own })).result.workspace.projects, original.workspace.projects);
  assert.equal((await notify(message)).status, 200);
  assert.equal((await notify(incoming('incomplete', phone, 'Missing watts'))).status, 200);
  const followUp = await until(() => replies[1]);
  assert.match(followUp.body.text.body, /watts each/);
  assert.doesNotMatch(followUp.body.text.body, /survey-draft=/);
  assert.deepEqual(aiCalls.map(call => call.input[0].content), [surveyText, 'Missing watts']);

  assert.equal((await notify(incoming('stop', phone, 'STOP'))).status, 200);
  assert.equal((await api('/api/copilot/whatsapp', { cookie: own })).result.enabled, false);
  assert.equal((await notify(incoming('afterStop'))).status, 200);
  const consent = await api('/api/copilot/consent', { method: 'POST', cookie: own, body: { accepted: false } });
  assert.equal(consent.response.status, 200);
  assert.equal((await api(draftApi, { cookie: own })).response.status, 404);
  assert.equal(aiCalls.length, 2);
  assert.equal(replies.length, 2);
});
