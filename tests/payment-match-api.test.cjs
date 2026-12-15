'use strict';

const assert = require('node:assert/strict');
const { createHash, randomBytes } = require('node:crypto');
const { spawn } = require('node:child_process');
const fs = require('node:fs');
const http = require('node:http');
const net = require('node:net');
const os = require('node:os');
const path = require('node:path');
const test = require('node:test');
const { encodeStore } = require('../store-crypto');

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

test('transfer screenshot matching is consented, private, review-only, and never records a payment', async () => {
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'sunwise-transfer-match-'));
  const port = await freePort();
  const installerId = '7bdcb7e3-b326-409f-9784-0ff4deacdbaa';
  const sessionToken = randomBytes(32).toString('base64url');
  const encryptionKey = randomBytes(32);
  let generated = {
    amountNaira: 500000, currency: 'NGN', reference: 'Payment INV-2026-ABC', senderName: 'John Green',
    transactionDate: '2026-12-15', transactionStatus: 'completed'
  };
  let providerRequest;
  let providerCalls = 0;
  const aiMock = http.createServer((req, res) => {
    let body = '';
    req.setEncoding('utf8');
    req.on('data', chunk => { body += chunk; });
    req.on('end', () => {
      providerCalls++;
      providerRequest = JSON.parse(body);
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ status: 'completed', output_text: JSON.stringify(generated) }));
    });
  });
  await new Promise((resolve, reject) => aiMock.listen(0, '127.0.0.1', error => error ? reject(error) : resolve()));
  const projectA = { id: 'project-a', name: 'Solar project A', customer: 'John Green', status: 'Quote ready', items: [] };
  const projectB = { id: 'project-b', name: 'Solar project B', customer: 'Mina Bello', status: 'Quote ready', items: [] };
  const invoices = [
    { id: 'INV-2026-ABC', projectId: projectA.id, customer: 'John Green', stage: 'Deposit', amount: 500000, paid: 0, status: 'Unpaid', payments: [] },
    { id: 'INV-2026-XYZ', projectId: projectB.id, customer: 'Mina Bello', stage: 'Balance', amount: 250000, paid: 0, status: 'Unpaid', payments: [] }
  ];
  fs.writeFileSync(path.join(dataDir, 'store.json'), encodeStore({
    installers: [{
      id: installerId, name: 'Test Installer', email: 'installer@example.test', passwordHash: 'test', salt: 'test',
      businessProfile: {}, version: 7,
      workspace: { projects: [projectA, projectB], catalog: [], invoices, customCategories: [] }
    }],
    sessions: [{ hash: createHash('sha256').update(sessionToken).digest('hex'), installerId, expires: Date.now() + 60_000 }]
  }, encryptionKey), { mode: 0o600 });
  const child = spawn(process.execPath, [path.join(__dirname, '..', 'server.js')], {
    cwd: path.join(__dirname, '..'),
    env: {
      ...process.env, NODE_ENV: 'test', HOST: '127.0.0.1', PORT: String(port),
      STORAGE_BACKEND: 'file', DATA_DIR: dataDir, DATABASE_URL: '', TEST_POSTGRES_URL: '',
      DATA_ENCRYPTION_KEY: encryptionKey.toString('base64'), PUBLIC_ORIGIN: '',
      AI_CALLS_HOURLY_LIMIT: '20', AI_CALLS_DAILY_LIMIT: '20',
      OPENAI_API_KEY: 'test-openai-key', OPENAI_TEST_ENDPOINT: `http://127.0.0.1:${aiMock.address().port}/v1/responses`
    },
    stdio: ['ignore', 'pipe', 'pipe']
  });
  child.__output = '';
  child.stdout.setEncoding('utf8').on('data', chunk => { child.__output += chunk; });
  child.stderr.setEncoding('utf8').on('data', chunk => { child.__output += chunk; });
  const url = `http://127.0.0.1:${port}`;
  const image = Buffer.from('RIFF0000WEBP');
  const baseBody = { contentType: 'image/webp', data: image.toString('base64') };
  const headers = { Cookie: `sunwise_session=${sessionToken}`, Origin: url, 'Content-Type': 'application/json' };

  try {
    await waitForServer(url, child);
    let response = await fetch(`${url}/api/payments/transfer-match/proposal`, {
      method: 'POST', headers: { Origin: url, 'Content-Type': 'application/json' }, body: JSON.stringify({ ...baseBody, consent: true })
    });
    assert.equal(response.status, 401, 'the endpoint requires installer authentication');
    assert.equal(providerCalls, 0);

    response = await fetch(`${url}/api/payments/transfer-match/proposal`, {
      method: 'POST', headers, body: JSON.stringify({ ...baseBody, consent: false })
    });
    assert.equal(response.status, 400, 'the image is not sent without explicit consent');
    assert.equal(providerCalls, 0);

    response = await fetch(`${url}/api/payments/transfer-match/proposal`, {
      method: 'POST', headers, body: JSON.stringify({ ...baseBody, contentType: 'image/png', consent: true })
    });
    assert.equal(response.status, 400, 'the server checks the actual image signature');
    assert.equal(providerCalls, 0);

    response = await fetch(`${url}/api/payments/transfer-match/proposal`, {
      method: 'POST', headers, body: JSON.stringify({ ...baseBody, consent: true })
    });
    assert.equal(response.status, 200);
    let proposal = await response.json();
    assert.equal(proposal.confident, true);
    assert.equal(proposal.proposal.invoiceId, 'INV-2026-ABC');
    assert.equal(proposal.requiresBankVerification, true);
    assert.equal(proposal.saved, false);
    assert.equal(proposal.extracted.amountNaira, 500000);
    assert.equal(providerRequest.store, false, 'the provider call does not persist the request');
    assert.equal(providerRequest.text.format.type, 'json_schema');
    const sentContext = JSON.stringify(providerRequest);
    assert.equal(sentContext.includes('John Green'), false, 'candidate customer names are not sent to AI');
    assert.equal(sentContext.includes('INV-2026-ABC'), false, 'candidate invoice identifiers are not sent to AI');

    generated = {
      amountNaira: 100000, currency: 'NGN', reference: 'BANK-REF-ONLY', senderName: 'Unknown Sender',
      transactionDate: null, transactionStatus: 'completed'
    };
    response = await fetch(`${url}/api/payments/transfer-match/proposal`, {
      method: 'POST', headers, body: JSON.stringify({ ...baseBody, consent: true })
    });
    assert.equal(response.status, 200);
    proposal = await response.json();
    assert.equal(proposal.confident, false, 'a low-signal partial payment is not presented as a confident match');
    assert.equal(proposal.proposal, null);

    generated = { ...generated, transactionStatus: 'pending' };
    response = await fetch(`${url}/api/payments/transfer-match/proposal`, {
      method: 'POST', headers, body: JSON.stringify({ ...baseBody, consent: true })
    });
    assert.equal(response.status, 200);
    proposal = await response.json();
    assert.equal(proposal.matches.length, 0, 'pending transfers are not matched to open invoices');

    response = await fetch(`${url}/api/workspace`, { headers: { Cookie: headers.Cookie } });
    assert.equal(response.status, 200);
    const workspace = await response.json();
    assert.equal(workspace.version, 7, 'proposal generation does not modify the workspace version');
    assert.deepEqual(workspace.workspace.invoices, invoices, 'proposal generation does not add payments or alter invoices');
    assert.equal(providerCalls, 3);
  } finally {
    child.kill();
    fs.rmSync(dataDir, { recursive: true, force: true });
    await new Promise(resolve => aiMock.close(resolve));
  }
});
