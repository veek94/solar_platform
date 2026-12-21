'use strict';

const assert = require('node:assert/strict');
const { spawn } = require('node:child_process');
const crypto = require('node:crypto');
const fs = require('node:fs');
const net = require('node:net');
const os = require('node:os');
const path = require('node:path');
const test = require('node:test');
const { encodeStore, decodeStore } = require('../store-crypto');
const { createProductEvent } = require('../server/product-metrics');
const { activeLeadInstallers } = require('../server/lead-routing');

const serverPath = path.join(__dirname, '..', 'server.js');

async function freePort() {
  const server = net.createServer();
  await new Promise((resolve, reject) => server.listen(0, '127.0.0.1', error => error ? reject(error) : resolve()));
  const port = server.address().port;
  await new Promise((resolve, reject) => server.close(error => error ? reject(error) : resolve()));
  return port;
}

async function waitForServer(url, child) {
  const deadline = Date.now() + 10_000;
  while (Date.now() < deadline) {
    if (child.exitCode !== null) throw new Error(`Server exited during startup: ${child.__output}`);
    try { if ((await fetch(`${url}/healthz`)).ok) return; } catch {}
    await new Promise(resolve => setTimeout(resolve, 100));
  }
  throw new Error(`Server did not start: ${child.__output}`);
}

async function runServer({ installers = [], enabled = false, minActive = 2 } = {}, run) {
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'sunwise-lead-routing-api-'));
  const port = await freePort();
  const url = `http://127.0.0.1:${port}`;
  const encryptionKey = crypto.randomBytes(32);
  const tokens = installers.map(() => crypto.randomBytes(32).toString('base64url'));
  const now = new Date().toISOString();
  const accounts = installers.map((fields, index) => ({
    id: fields.id,
    name: `Installer ${index + 1}`,
    email: `installer${index + 1}@example.test`,
    plan: 'free',
    version: 1,
    verifiedAt: now,
    businessProfile: {
      businessName: `Installer ${index + 1} Solar`, registrationNumber: `RC-${index + 1}`,
      phone: `+23480312345${String(index).padStart(2, '0')}`, city: 'Ikeja', stateCode: 'LAGOS'
    },
    contactVerification: {
      email: { address: `installer${index + 1}@example.test`, verifiedAt: now },
      phone: { number: `+23480312345${String(index).padStart(2, '0')}`, verifiedAt: now }
    },
    workspace: {
      projects: [{ id: `completed-${fields.id}`, status: 'Completed', customerMessages: [] }],
      catalog: [], invoices: [], customCategories: []
    },
    ...fields
  }));
  const sessions = accounts.map((account, index) => ({
    hash: crypto.createHash('sha256').update(tokens[index]).digest('hex'),
    installerId: account.id,
    expires: Date.now() + 60 * 60 * 1000
  }));
  const events = accounts.map(account => createProductEvent('quote_sent', now, { installerId: account.id, projectId: `project-${account.id}` }));
  fs.writeFileSync(path.join(dataDir, 'store.json'), encodeStore({ installers: accounts, sessions, events, leads: [], leadOffers: [] }, encryptionKey), { mode: 0o600 });
  const child = spawn(process.execPath, [serverPath], {
    cwd: path.join(__dirname, '..'),
    env: {
      ...process.env, NODE_ENV: 'test', HOST: '127.0.0.1', PORT: String(port),
      STORAGE_BACKEND: 'file', DATA_DIR: dataDir, DATABASE_URL: '', TEST_POSTGRES_URL: '',
      DATA_ENCRYPTION_KEY: encryptionKey.toString('base64'), PUBLIC_ORIGIN: '',
      FEATURE_LEAD_ROUTING: String(enabled),
      LEAD_ROUTING_MIN_ACTIVE_PER_CITY: String(minActive),
      LEAD_ROUTING_CANDIDATES_PER_ROUND: '2'
    },
    stdio: ['ignore', 'pipe', 'pipe']
  });
  child.__output = '';
  child.stdout.setEncoding('utf8').on('data', chunk => { child.__output += chunk; });
  child.stderr.setEncoding('utf8').on('data', chunk => { child.__output += chunk; });
  try {
    await waitForServer(url, child);
    await run({
      url,
      tokens,
      headersFor: index => ({ Cookie: `sunwise_session=${tokens[index]}`, Origin: url, 'Content-Type': 'application/json' }),
      readStore: () => decodeStore(fs.readFileSync(path.join(dataDir, 'store.json'), 'utf8'), encryptionKey, { requireEncryption: true })
    });
  } finally {
    child.kill();
    await new Promise(resolve => child.once('exit', resolve));
    fs.rmSync(dataDir, { recursive: true, force: true });
  }
}

test('lead routing is disabled by default and publishes no installer matching control', async () => {
  const ids = Array.from({ length: 10 }, (_, index) => `0000000${index + 1}-0000-4000-8000-000000000001`);
  await runServer({ installers: ids.map(id => ({ id })) }, async ({ url }) => {
    const landingResponse = await fetch(`${url}/api/public/landing`);
    assert.equal(landingResponse.status, 200);
    assert.equal((await landingResponse.json()).leadRoutingEnabled, false);
    const response = await fetch(`${url}/api/public/lead`, {
      method: 'POST', headers: { Origin: url, 'Content-Type': 'application/json' },
      body: JSON.stringify({ consentToShare: true })
    });
    assert.equal(response.status, 404);
  });
});

test('lead request requires consent, shares no contact before acceptance, and creates a survey-only project once', async () => {
  const ids = Array.from({ length: 10 }, (_, index) => `0000000${index + 1}-0000-4000-8000-000000000001`);
  await runServer({ enabled: true, minActive: 10, installers: ids.map(id => ({ id })) }, async ({ url, tokens, headersFor, readStore }) => {
    const seeded = readStore();
    assert.equal(activeLeadInstallers(seeded, { city: 'Ikeja', stateCode: 'LAGOS' }, Date.now()).length, 10, JSON.stringify({ installer: seeded.installers[0], event: seeded.events[0], count: activeLeadInstallers(seeded, { city: 'Ikeja', stateCode: 'LAGOS' }, Date.now()).length }));
    const landingResponse = await fetch(`${url}/api/public/landing`);
    assert.equal((await landingResponse.json()).leadRoutingEnabled, true);
    const payload = {
      dailyEnergyKwh: 4.1, peakLoadKw: 0.6, backupHours: 8, stateCode: 'LAGOS',
      name: 'Test Customer', phone: '+2348031234567', email: 'customer@example.test', city: 'Ikeja', consentToShare: true
    };
    let response = await fetch(`${url}/api/public/lead`, {
      method: 'POST', headers: { Origin: url, 'Content-Type': 'application/json' },
      body: JSON.stringify({ ...payload, consentToShare: false })
    });
    assert.equal(response.status, 400);
    assert.equal(readStore().leads.length, 0);

    response = await fetch(`${url}/api/public/lead`, {
      method: 'POST', headers: { Origin: url, 'Content-Type': 'application/json' }, body: JSON.stringify(payload)
    });
    assert.equal(response.status, 201, await response.clone().text());
    const submitted = await response.json();
    assert.equal(submitted.status, 'offered');
    assert.equal(Object.hasOwn(submitted, 'phone'), false);
    const storeAfterSubmit = readStore();
    assert.equal(storeAfterSubmit.leads.length, 1);
    assert.equal(storeAfterSubmit.leadOffers.length, 2);
    const [lead] = storeAfterSubmit.leads;

    const offerResponses = await Promise.all(tokens.map((token, index) => fetch(`${url}/api/installer/lead-offers`, {
      headers: headersFor(index)
    })));
    const offersByInstaller = await Promise.all(offerResponses.map(async result => {
      assert.equal(result.status, 200);
      return (await result.json()).offers;
    }));
    const offers = offersByInstaller.flatMap((items, installerIndex) => items.map(offer => ({ ...offer, installerIndex })));
    assert.equal(offers.length, 2);
    assert.equal(Object.hasOwn(offers[0], 'phone'), false);
    assert.equal(Object.hasOwn(offers[0], 'name'), false);

    const ownerIndex = offers[0].installerIndex;
    const otherIndex = offers[1].installerIndex;
    response = await fetch(`${url}/api/installer/lead-offers/${offers[0].id}/accept`, {
      method: 'POST', headers: headersFor(otherIndex), body: '{}'
    });
    assert.equal(response.status, 404, 'another installer cannot accept an offer assigned to a different account');
    response = await fetch(`${url}/api/installer/lead-offers/${offers[0].id}/accept`, {
      method: 'POST', headers: headersFor(ownerIndex), body: '{}'
    });
    assert.equal(response.status, 200, await response.clone().text());
    const accepted = await response.json();
    assert.equal(accepted.status, 'accepted');
    const workspaceResponse = await fetch(`${url}/api/workspace`, { headers: headersFor(0) });
    const workspace = await workspaceResponse.json();
    const project = workspace.workspace.projects.find(item => item.id === accepted.projectId);
    assert.equal(project.customer, 'Test Customer');
    assert.equal(project.phone, '2348031234567');
    assert.equal(project.status, 'Survey required');
    assert.deepEqual(project.items, []);
    assert.equal(readStore().leads.find(item => item.id === lead.id).feeEligibleAt, undefined, 'matching alone never creates fee eligibility');

    response = await fetch(`${url}/api/installer/lead-offers/${offers[1].id}/accept`, {
      method: 'POST', headers: headersFor(otherIndex), body: '{}'
    });
    assert.equal(response.status, 409, 'the first installer response wins');
    const otherWorkspace = await fetch(`${url}/api/workspace`, { headers: headersFor(otherIndex) });
    assert.equal((await otherWorkspace.json()).workspace.projects.some(item => item.leadId === lead.id), false);
  });
});

test('below-threshold request returns calculator-only status and does not retain contact details', async () => {
  const id = 'c135c986-bfd4-4315-91f4-8c89157b93fb';
  await runServer({ enabled: true, minActive: 2, installers: [{ id }] }, async ({ url, readStore }) => {
    const response = await fetch(`${url}/api/public/lead`, {
      method: 'POST', headers: { Origin: url, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        dailyEnergyKwh: 4.1, peakLoadKw: 0.6, backupHours: 8, stateCode: 'LAGOS',
        name: 'Waitlisted Customer', phone: '+2348031234567', email: 'waitlisted@example.test', city: 'Ikeja', consentToShare: true
      })
    });
    assert.equal(response.status, 201);
    const result = await response.json();
    assert.equal(result.status, 'waitlist');
    assert.match(result.message, /contact details have not been shared/);
    assert.equal(readStore().leads.length, 0);
    assert.equal(readStore().leadOffers.length, 0);
  });
});
