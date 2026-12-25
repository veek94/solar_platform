const assert = require('node:assert/strict');
const { spawn } = require('node:child_process');
const crypto = require('node:crypto');
const fs = require('node:fs');
const net = require('node:net');
const os = require('node:os');
const path = require('node:path');
const test = require('node:test');
const { decodeStore } = require('../store-crypto');

const serverPath = path.join(__dirname, '..', 'server.js');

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

test('landing API renders configured proof and pricing and records real funnel milestones without PII', async () => {
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'sunwise-landing-api-'));
  const port = await freePort();
  const url = `http://127.0.0.1:${port}`;
  const adminToken = crypto.randomBytes(32).toString('base64url');
  const encryptionKey = crypto.randomBytes(32);
  const child = spawn(process.execPath, [serverPath], {
    cwd: path.join(__dirname, '..'),
    env: {
      ...process.env, NODE_ENV: 'development', HOST: '127.0.0.1', PORT: String(port),
      STORAGE_BACKEND: 'file', DATA_DIR: dataDir, DATABASE_URL: '', TEST_POSTGRES_URL: '',
      DATA_ENCRYPTION_KEY: encryptionKey.toString('base64'), SUNWISE_ADMIN_TOKEN: adminToken,
      PUBLIC_ORIGIN: ''
    },
    stdio: ['ignore', 'pipe', 'pipe']
  });
  child.__output = '';
  child.stdout.setEncoding('utf8').on('data', chunk => { child.__output += chunk; });
  child.stderr.setEncoding('utf8').on('data', chunk => { child.__output += chunk; });

  try {
    await waitForServer(url, child);
    let pageResponse = await fetch(`${url}/`);
    assert.equal(pageResponse.status, 200);
    const pageHtml = await pageResponse.text();
    for (const section of ['landing-title', 'see-it', 'calculator', 'pricing', 'workflow', 'proof', 'trust', 'faq']) assert.match(pageHtml, new RegExp(`id="${section}"`));
    assert.match(pageHtml, /id="public-sizing-form"/);
    assert.match(pageHtml, /id="sample-quote-download"/);
    assert.match(pageHtml, /Download sample quote PDF/);
    assert.match(pageHtml, /src="\/landing\.js\?v=\d+"/);
    assert.match(pageHtml, /Freezer · 2 fans · TV · 4 lights/);
    assert.ok(pageHtml.indexOf('/shared/sample-project.js?v=1') < pageHtml.indexOf('/landing.js'));
    const sampleScriptResponse = await fetch(`${url}/shared/sample-project.js?v=1`);
    assert.equal(sampleScriptResponse.status, 200);
    assert.match(await sampleScriptResponse.text(), /createSampleQuotePdf/);
    assert.match(pageHtml, /New surveys and their photos can be queued in this browser while offline/);
    assert.match(pageHtml, /keep a separate record until the app shows Synced/);
    assert.doesNotMatch(pageHtml, /offline survey submission and reliable later sync are not complete/);
    assert.match(pageHtml, /This calculator does not ask for contact details/);
    assert.match(pageHtml, /id="hero-whatsapp"[^>]*data-track="cta_whatsapp"[^>]*hidden/);
    assert.match(pageHtml, /id="pro-yearly-price"/);
    assert.ok(pageHtml.indexOf('/shared/sizing.js') < pageHtml.indexOf('/landing.js'));

    let response = await fetch(`${url}/api/public/landing`);
    assert.equal(response.status, 200);
    let landing = await response.json();
    assert.equal(landing.pricing.pro_yearly_kobo > 0, true);
    assert.equal(landing.proof.length, 0);
    assert.equal(landing.business, null);
    assert.equal(landing.foundingSlotsRemaining, landing.pricing.founding_slots_total);

    response = await fetch(`${url}/api/public/size`, {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ dailyEnergyKwh: 4.1, peakLoadKw: 0.6, backupHours: 8, state: 'LAGOS' })
    });
    assert.equal(response.status, 200, await response.clone().text());
    const sizing = await response.json();
    assert.equal(sizing.estimateOnly, true);
    assert.equal(sizing.stateCode, 'LAGOS');
    assert.ok(sizing.ranges.inverterKva);
    assert.equal(Object.hasOwn(sizing, 'products'), false);
    assert.equal(Object.hasOwn(sizing, 'price'), false);

    for (let attempt = 1; attempt < 30; attempt++) {
      response = await fetch(`${url}/api/public/size`, {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ dailyEnergyKwh: 4.1, peakLoadKw: 0.6, backupHours: 8, state: 'LAGOS' })
      });
      assert.equal(response.status, 200, await response.text());
    }
    response = await fetch(`${url}/api/public/size`, {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ dailyEnergyKwh: 4.1, peakLoadKw: 0.6, backupHours: 8, state: 'LAGOS' })
    });
    assert.equal(response.status, 429);
    assert.ok(Number(response.headers.get('retry-after')) > 0);

    response = await fetch(`${url}/api/public/event`, {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ name: 'landing_view' })
    });
    assert.equal(response.status, 202);
    response = await fetch(`${url}/api/public/event`, {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ name: 'landing_view', email: 'private@example.test' })
    });
    assert.equal(response.status, 400);
    response = await fetch(`${url}/api/public/event`, {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ name: 'signup_completed' })
    });
    assert.equal(response.status, 400);

    const authorization = { Authorization: `Bearer ${adminToken}`, 'Content-Type': 'application/json' };
    const proof = [
      { displayName: 'Installer A', role: 'Installer', statement: 'Verified and approved for publication.', verified: true, permission: true },
      { displayName: 'Installer B', role: 'Installer', statement: 'Permission is not available.', verified: true, permission: false }
    ];
    response = await fetch(`${url}/api/admin/config/proof`, { method: 'PUT', headers: authorization, body: JSON.stringify({ entries: proof }) });
    assert.equal(response.status, 200, await response.text());
    const business = {
      registeredName: 'Example Solar Ltd', registrationNumber: 'RC123456', businessAddress: 'Lagos, Nigeria',
      contactEmail: 'hello@example.test', whatsappE164: '+2348012345678',
      privacyUrl: 'https://example.test/privacy', termsUrl: 'https://example.test/terms'
    };
    response = await fetch(`${url}/api/admin/config/public-business`, { method: 'PUT', headers: authorization, body: JSON.stringify(business) });
    assert.equal(response.status, 200, await response.text());
    landing = await (await fetch(`${url}/api/public/landing`)).json();
    assert.deepEqual(landing.proof.map(entry => entry.displayName), ['Installer A']);
    assert.deepEqual(landing.business, business);

    response = await fetch(`${url}/api/register`, {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ name: 'Landing Test Installer', email: `landing-${crypto.randomUUID()}@example.test`, password: 'test-only long password phrase' })
    });
    assert.equal(response.status, 201, await response.text());
    const sessionCookie = response.headers.get('set-cookie').split(';')[0];
    response = await fetch(`${url}/api/analytics/event`, {
      method: 'POST', headers: { Cookie: sessionCookie, 'Content-Type': 'application/json' }, body: JSON.stringify({ name: 'whatsapp_share' })
    });
    assert.equal(response.status, 202);
    const workspace = {
      projects: [{ id: 'sample-priced-project', status: 'Quote ready', items: [{ label: 'Sample inverter', qty: 1, price: 150000 }] }],
      catalog: [], invoices: [], customCategories: []
    };
    response = await fetch(`${url}/api/workspace`, {
      method: 'PUT', headers: { Cookie: sessionCookie, 'Content-Type': 'application/json' },
      body: JSON.stringify({ baseVersion: 1, workspace })
    });
    assert.equal(response.status, 200, await response.text());
    response = await fetch(`${url}/api/projects/sample-priced-project/customer-link`, { method: 'POST', headers: { Cookie: sessionCookie } });
    const customerLinkText = await response.text();
    assert.equal(response.status, 200, customerLinkText);
    const customerLink = JSON.parse(customerLinkText);
    response = await fetch(`${url}/api/customer/${customerLink.token}`);
    assert.equal(response.status, 200, await response.text());
    await fetch(`${url}/api/customer/${customerLink.token}`);

    const store = decodeStore(fs.readFileSync(path.join(dataDir, 'store.json'), 'utf8'), encryptionKey, { requireEncryption: true });
    const eventNames = store.events.map(event => event.name);
    assert.equal(eventNames.filter(name => name === 'landing_view').length, 1);
    assert.equal(eventNames.filter(name => name === 'signup_completed').length, 1);
    assert.equal(eventNames.filter(name => name === 'first_quote_sent').length, 1);
    assert.equal(eventNames.filter(name => name === 'quote_sent').length, 1);
    assert.equal(eventNames.filter(name => name === 'project_created').length, 1);
    assert.equal(eventNames.filter(name => name === 'whatsapp_share').length, 1);
    assert.deepEqual(Object.keys(store.events.find(event => event.name === 'landing_view')).sort(), ['createdAt', 'name']);
    assert.ok(store.events.every(event => !Object.keys(event).some(key => ['installerId', 'projectId', 'invoiceId', 'email'].includes(key))));
    assert.ok(!JSON.stringify(store.events).includes('example.test'));
    response = await fetch(`${url}/api/admin/metrics`);
    assert.equal(response.status, 503);
  } finally {
    if (child.exitCode === null) child.kill('SIGTERM');
    await new Promise(resolve => {
      if (child.exitCode !== null) resolve();
      else child.once('exit', resolve);
    });
    fs.rmSync(dataDir, { recursive: true, force: true });
  }
});
