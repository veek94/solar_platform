'use strict';

const assert = require('node:assert/strict');
const { createHash, randomBytes } = require('node:crypto');
const { spawn } = require('node:child_process');
const fs = require('node:fs');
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

function project(id, token) {
  return {
    id, name: 'Solar installation', customer: 'Customer', city: 'Ikeja', state: 'Lagos', status: 'Completed',
    items: [{ label: 'Solar panel', qty: 1, price: 1000 }], design: { inverter: 1, battery: 2, pv: 1, energy: 2 },
    customerAccess: { tokenHash: createHash('sha256').update(token).digest('hex'), createdAt: new Date().toISOString(), expiresAt: Date.now() + 60000 }
  };
}

test('customer quote badge follows registration/contact/completed-job rule and ignores optional KYC approval', async () => {
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'sunwise-public-verification-badge-'));
  const port = await freePort();
  const url = `http://127.0.0.1:${port}`;
  const key = randomBytes(32);
  const unqualifiedToken = randomBytes(32).toString('base64url');
  const qualifiedToken = randomBytes(32).toString('base64url');
  const reviewToken = randomBytes(32).toString('base64url');
  const reviewProject = { ...project('p-review', reviewToken), status: 'Quote ready' };
  const now = new Date().toISOString();
  const session = randomBytes(32).toString('base64url');
  const paymentDetails = { bankName: 'Example Bank', accountName: 'Verified Solar', accountNumber: '0012345678' };
  const installers = [
    {
      id: 'bdc643c4-c333-4cc4-84d5-c7f341d609e8', name: 'KYC-only Installer', email: 'kyc@example.test',
      businessProfile: { businessName: 'KYC Solar', phone: '+2348011111111' }, kyc: { status: 'Verified', reviewedAt: now },
      workspace: { projects: [project('p-kyc', unqualifiedToken)], catalog: [], invoices: [] }
    },
    {
      id: 'c8c7244f-4815-4bd6-9a45-9c58fe1991ae', name: 'Qualified Installer', version: 1, email: 'verified@example.test',
      businessProfile: { businessName: 'Verified Solar', registrationNumber: 'RC-12345', phone: '+2348022222222' },
      contactVerification: {
        email: { address: 'verified@example.test', verifiedAt: now },
        phone: { number: '+2348022222222', verifiedAt: now }
      }, workspace: { projects: [project('p-verified', qualifiedToken), reviewProject], catalog: [],
        invoices: [{ id: 'INV-TEST', projectId: 'p-verified', amount: 1000, paid: 0, status: 'Issued', items: [], pendingRevision: { revision: 2, status: 'Awaiting customer review', amount: 2000, items: [] } }] }
    }
  ];
  fs.writeFileSync(path.join(dataDir, 'store.json'), encodeStore({ installers, sessions: [{
    hash: createHash('sha256').update(session).digest('hex'), installerId: installers[1].id, expires: Date.now() + 60000
  }] }, key), { mode: 0o600 });
  const child = spawn(process.execPath, [path.join(__dirname, '..', 'server.js')], {
    cwd: path.join(__dirname, '..'),
    env: {
      ...process.env, NODE_ENV: 'test', HOST: '127.0.0.1', PORT: String(port),
      STORAGE_BACKEND: 'file', DATA_DIR: dataDir, DATABASE_URL: '', TEST_POSTGRES_URL: '',
      DATA_ENCRYPTION_KEY: key.toString('base64'), PUBLIC_ORIGIN: ''
    }, stdio: ['ignore', 'pipe', 'pipe']
  });
  child.__output = '';
  child.stdout.setEncoding('utf8').on('data', chunk => { child.__output += chunk; });
  child.stderr.setEncoding('utf8').on('data', chunk => { child.__output += chunk; });

  try {
    await waitForServer(url, child);
    const kycResponse = await fetch(`${url}/api/customer/${unqualifiedToken}`);
    assert.equal(kycResponse.status, 200);
    assert.equal((await kycResponse.json()).businessContact.verified, false);

    const verifiedResponse = await fetch(`${url}/api/customer/${qualifiedToken}`);
    assert.equal(verifiedResponse.status, 200);
    assert.equal((await verifiedResponse.json()).businessContact.verified, true);

    const paymentPath = url + '/api/account/invoice-payment-details';
    const headers = { Origin: url, 'Content-Type': 'application/json' };
    const save = (body, authenticated = true) => fetch(paymentPath, {
      method: 'PUT', headers: authenticated ? { ...headers, Cookie: 'sunwise_session=' + session } : headers,
      body: JSON.stringify(body)
    });
    const customer = async token => (await fetch(url + '/api/customer/' + token)).json();
    assert.equal((await save(paymentDetails, false)).status, 401);
    assert.equal((await save({ ...paymentDetails, accountNumber: '123' })).status, 422);
    const saved = await save(paymentDetails);
    assert.equal(saved.status, 200);
    assert.deepEqual((await saved.json()).businessProfile.invoicePaymentDetails, paymentDetails);
    const issued = await customer(qualifiedToken);
    assert.deepEqual(issued.invoices[0].paymentDetails, paymentDetails);
    assert.deepEqual(issued.quotePaymentDetails, paymentDetails);
    const download = (token, file) => fetch(url + '/api/customer/' + token + '/' + file);
    for (const file of ['quote.pdf', 'invoice.pdf?id=INV-TEST', 'invoice.pdf?id=INV-TEST&revision=2']) {
      const response = await download(qualifiedToken, file);
      assert.equal(response.status, 200);
      assert.equal(response.headers.get('content-type'), 'application/pdf');
      assert.match(response.headers.get('content-disposition'), /^attachment; filename="Sunwise-.*\.pdf"$/);
      assert.match(response.headers.get('cache-control'), /no-store/);
      const bytes = Buffer.from(await response.arrayBuffer());
      assert.equal(bytes.subarray(0, 5).toString(), '%PDF-');
      assert.equal((await require('pdf-lib').PDFDocument.load(bytes)).getPageCount(), 1);
    }
    assert.equal((await download(qualifiedToken, 'invoice.pdf?id=INV-TEST&revision=3')).status, 404);
    const reviewPath = url + '/api/customer/' + reviewToken;
    const acceptReview = () => fetch(reviewPath + '/accept', {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}'
    });
    const ownerHeaders = { 'Content-Type': 'application/json', Cookie: 'sunwise_session=' + session };
    async function updateReviewedQuote(action, acknowledgement = false) {
      const { version, workspace } = await (await fetch(url + '/api/workspace', { headers: ownerHeaders })).json();
      if (acknowledgement) return fetch(url + '/api/projects/p-review/quote-review', {
        method: 'POST', headers: ownerHeaders, body: JSON.stringify({ baseVersion: version })
      });
      action(workspace.projects.find(entry => entry.id === 'p-review'));
      return fetch(url + '/api/workspace', {
        method: 'PUT', headers: ownerHeaders,
        body: JSON.stringify({ baseVersion: version, workspace })
      });
    }
    assert.equal((await customer(reviewToken)).project.status, 'Estimate under review');
    assert.equal((await customer(reviewToken)).quotePaymentDetails, null);
    assert.equal((await download(reviewToken, 'quote.pdf')).status, 200);
    assert.equal((await acceptReview()).status, 409);
    assert.equal((await updateReviewedQuote(project => { project.status = 'In progress'; })).status, 422);
    assert.equal((await updateReviewedQuote(project => { project.quoteReviewStamp = 'fake'; })).status, 200);
    assert.equal((await acceptReview()).status, 409);
    assert.equal((await updateReviewedQuote(() => {}, true)).status, 200);
    assert.equal((await customer(reviewToken)).project.status, 'Quote ready');
    assert.equal((await updateReviewedQuote(project => { project.items[0].price += 100; })).status, 200);
    assert.equal((await acceptReview()).status, 409, 'changing a price invalidates the reviewed revision');
    assert.equal((await updateReviewedQuote(() => {}, true)).status, 200);
    assert.equal((await acceptReview()).status, 200);
    assert.equal((await download(unqualifiedToken, 'invoice.pdf?id=INV-TEST')).status, 404);
    assert.equal((await download('x'.repeat(40), 'quote.pdf')).status, 404);
    assert.equal(issued.businessContact.phone, '+2348022222222');
    assert.equal(issued.businessContact.invoicePaymentDetails, undefined);
    assert.equal(JSON.stringify(await customer(unqualifiedToken)).includes(paymentDetails.accountNumber), false);
    assert.equal((await save({ bankName: '', accountName: '', accountNumber: '' })).status, 200);
    assert.equal((await customer(qualifiedToken)).invoices[0].paymentDetails, null);
    assert.equal((await customer(qualifiedToken)).quotePaymentDetails, null);
  } finally {
    child.kill();
    await new Promise(resolve => child.once('exit', resolve));
    fs.rmSync(dataDir, { recursive: true, force: true });
  }
});
