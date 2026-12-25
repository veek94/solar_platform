'use strict';

const assert = require('node:assert/strict');
const { createHash, createHmac, randomBytes } = require('node:crypto');
const { spawn } = require('node:child_process');
const fs = require('node:fs');
const http = require('node:http');
const net = require('node:net');
const os = require('node:os');
const path = require('node:path');
const test = require('node:test');
const { encodeStore, decodeStore } = require('../store-crypto');

async function freePort() {
  const server = net.createServer();
  await new Promise((resolve, reject) => server.listen(0, '127.0.0.1', error => error ? reject(error) : resolve()));
  const port = server.address().port;
  await new Promise((resolve, reject) => server.close(error => error ? reject(error) : resolve()));
  return port;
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

test('phone verification survives profile autosave and concurrent confirmation retries', async () => {
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'sunwise-account-verification-'));
  const port = await freePort();
  let smsBody = '';
  const messagingMock = http.createServer((req, res) => {
    let body = '';
    req.setEncoding('utf8');
    req.on('data', chunk => { body += chunk; });
    req.on('end', () => {
      const request = JSON.parse(body);
      smsBody = request.body;
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ success: true, id: 'message-test-1' }));
    });
  });
  await new Promise((resolve, reject) => messagingMock.listen(0, '127.0.0.1', error => error ? reject(error) : resolve()));
  const messagingPort = messagingMock.address().port;
  const url = `http://127.0.0.1:${port}`;
  const encryptionKey = randomBytes(32);
  const sessionToken = randomBytes(32).toString('base64url');
  const installerId = 'a15323a2-9b81-4f1a-90c3-fdfbe83d4276';
  const oldInstallerId = '4f14007e-b6af-46a4-83a2-d1412b9e5bf2';
  const oldSessionToken = randomBytes(32).toString('base64url');
  const phone = '+2348031234567';
  const appSecret = 'synthetic-whatsapp-app-secret';
  fs.writeFileSync(path.join(dataDir, 'store.json'), encodeStore({
    installers: [{
      id: installerId, name: 'Test Installer', email: 'installer@example.test',
      businessProfile: { businessName: 'Test Solar', phone: '', address: '1 Example Road', serviceArea: 'Lagos' },
      workspace: { projects: [], catalog: [], invoices: [] }
    }, {
      id: oldInstallerId, name: 'Other Installer', email: 'private-other@example.test',
      businessProfile: { phone },
      contactVerification: { phone: { number: phone, verifiedAt: new Date().toISOString() } },
      workspace: { projects: [], catalog: [], invoices: [] }
    }],
    sessions: [[sessionToken, installerId], [oldSessionToken, oldInstallerId]].map(([token, owner]) => ({
      hash: createHash('sha256').update(token).digest('hex'), installerId: owner, expires: Date.now() + 60_000
    }))
  }, encryptionKey), { mode: 0o600 });
  const child = spawn(process.execPath, [path.join(__dirname, '..', 'server.js')], {
    cwd: path.join(__dirname, '..'),
    env: {
      ...process.env, NODE_ENV: 'test', HOST: '127.0.0.1', PORT: String(port),
      STORAGE_BACKEND: 'file', DATA_DIR: dataDir, DATABASE_URL: '', TEST_POSTGRES_URL: '',
      DATA_ENCRYPTION_KEY: encryptionKey.toString('base64'), PUBLIC_ORIGIN: '',
      WHATSAPP_VERIFY_TOKEN: 'test-token', WHATSAPP_APP_SECRET: appSecret,
      WHATSAPP_PHONE_NUMBER_ID: '1234567890', WHATSAPP_ACCESS_TOKEN: '', SMS_VERIFICATION_LIMIT: '3',
      MESSAGING_NG_PUBLIC_KEY: 'public-test-key', MESSAGING_NG_SECRET_KEY: 'secret-test-key',
      MESSAGING_NG_SENDER_ID: 'SUNWISE', MESSAGING_NG_TEST_BASE_URL: `http://127.0.0.1:${messagingPort}`
    },
    stdio: ['ignore', 'pipe', 'pipe']
  });
  child.__output = '';
  child.stdout.setEncoding('utf8').on('data', chunk => { child.__output += chunk; });
  child.stderr.setEncoding('utf8').on('data', chunk => { child.__output += chunk; });
  const headers = { Cookie: `sunwise_session=${sessionToken}`, Origin: url, 'Content-Type': 'application/json' };

  try {
    await waitForServer(url, child);
    let response = await fetch(`${url}/api/account/verification/phone/request`, {
      method: 'POST', headers, body: JSON.stringify({ phone: '+234 803 123 4567' })
    });
    assert.equal(response.status, 200);
    assert.match(smsBody, /Your Sunwise verification code is (\d{6})\./);
    const code = smsBody.match(/Your Sunwise verification code is (\d{6})\./)[1];
    const link = (operation, body, requestHeaders = headers) => fetch(`${url}/api/account/verification/whatsapp-link/${operation}`, {
      method: 'POST', headers: requestHeaders, body: JSON.stringify(body)
    });
    assert.equal((await link('confirm', { code })).status, 400, 'ordinary phone verification cannot confirm a link');

    response = await fetch(`${url}/api/account/profile`, {
      method: 'PUT', headers,
      body: JSON.stringify({ name: 'Test Installer', businessName: 'Test Solar', registrationNumber: 'RC-12345', city: 'Ikeja', stateCode: 'Lagos', phone: '+2348031234567', address: '1 Example Road', serviceArea: 'Lagos' })
    });
    assert.equal(response.status, 200, 'the settings autosave must not remove the pending challenge');

    const confirm = () => fetch(`${url}/api/account/verification/phone/confirm`, {
      method: 'POST', headers, body: JSON.stringify({ code, phone: '+234 803 123 4567' })
    });
    const confirmations = await Promise.all([confirm(), confirm()]);
    const results = await Promise.all(confirmations.map(async result => ({ status: result.status, body: await result.json() })));
    assert.deepEqual(results.map(result => result.status), [200, 200], 'a retry after a successful confirmation must not surface a consumed-code error');
    assert.equal(results.filter(result => result.body.alreadyVerified === true).length, 1);
    assert.equal(results.every(result => result.body.contactVerification.phoneVerified), true);

    const saved = decodeStore(fs.readFileSync(path.join(dataDir, 'store.json'), 'utf8'), encryptionKey, { requireEncryption: true });
    const installer = saved.installers.find(item => item.id === installerId);
    assert.equal(installer.businessProfile.phone, '+2348031234567');
    assert.equal(installer.businessProfile.registrationNumber, 'RC-12345');
    assert.equal(installer.businessProfile.city, 'Ikeja');
    assert.equal(installer.businessProfile.stateCode, 'LAGOS');
    assert.equal(installer.contactVerification.phone.number, '+2348031234567');
    assert.equal(installer.contactVerificationChallenges?.phone, undefined, 'the successful challenge must be consumed');

    const oldHeaders = { ...headers, Cookie: `sunwise_session=${oldSessionToken}` };
    const inbox = requestHeaders => fetch(`${url}/api/whatsapp/inbox`, { headers: requestHeaders }).then(res => res.json());
    const conflict = await inbox(headers);
    assert.equal(conflict.phoneLink, 'review');
    assert.equal(conflict.competingPhoneClaims, 1);
    assert.doesNotMatch(JSON.stringify(conflict), /private-other@example\.test|4f14007e/);
    assert.equal((await link('request', { phone: '+2348010000000' })).status, 400);
    assert.equal((await link('request', {})).status, 200);
    const linkCode = smsBody.match(/Your Sunwise WhatsApp link code is (\d{6})\./)[1];
    assert.equal((await link('confirm', { code: linkCode }, oldHeaders)).status, 400);
    assert.equal((await link('confirm', { code: linkCode === '000000' ? '111111' : '000000' })).status, 400);
    assert.equal((await inbox(headers)).phoneLink, 'review');
    assert.equal((await link('confirm', { code: linkCode })).status, 200);
    assert.equal((await link('confirm', { code: linkCode })).status, 400);
    assert.equal((await inbox(headers)).phoneLink, 'linked');
    assert.equal((await inbox(oldHeaders)).phoneLink, 'review');
    const previous = await fetch(`${url}/api/account/verification`, { headers: oldHeaders }).then(res => res.json());
    assert.equal(previous.phoneVerified, true, 'moving WhatsApp does not revoke the other workspace’s contact verification');
    assert.equal((await fetch(`${url}/api/whatsapp/ai-consent`, {
      method: 'POST', headers, body: JSON.stringify({ accepted: false })
    })).status, 200);
    assert.equal((await inbox(headers)).phoneLink, 'linked', 'the routing link is independent of AI consent');
    const raw = JSON.stringify({ object: 'whatsapp_business_account', entry: [{ changes: [{ field: 'messages', value: {
      metadata: { phone_number_id: '1234567890' }, messages: [{
        id: 'wamid.link-routing-check', from: phone.slice(1), timestamp: String(Math.floor(Date.now() / 1000)),
        type: 'text', text: { body: 'Synthetic intake message' }
      }]
    } }] }] });
    assert.equal((await fetch(`${url}/api/webhooks/whatsapp`, {
      method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Hub-Signature-256': `sha256=${createHmac('sha256', appSecret).update(raw).digest('hex')}` }, body: raw
    })).status, 200);
    assert.deepEqual((await inbox(headers)).messages.map(item => item.message), ['Synthetic intake message']);
    assert.equal((await inbox(oldHeaders)).messages.length, 0);
  } finally {
    child.kill();
    await new Promise(resolve => messagingMock.close(resolve));
    fs.rmSync(dataDir, { recursive: true, force: true });
  }
});
