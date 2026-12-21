const assert = require('node:assert/strict');
const { spawn } = require('node:child_process');
const crypto = require('node:crypto');
const fs = require('node:fs');
const net = require('node:net');
const os = require('node:os');
const path = require('node:path');
const test = require('node:test');
const { decodeStore } = require('../store-crypto');
const { DEFAULT_PRICING } = require('../server/plan-billing');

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
    try {
      const response = await fetch(`${url}/healthz`);
      if (response.ok) return;
    } catch {}
    await new Promise(resolve => setTimeout(resolve, 100));
  }
  throw new Error(`Server did not start: ${child.__output}`);
}

function isoDayOffset(offset) {
  const date = new Date();
  date.setUTCDate(date.getUTCDate() + offset);
  return date.toISOString().slice(0, 10);
}

test('plan admin uses a separate credential, audits changes, and shares configured limits with workspace access', async () => {
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'sunwise-plan-admin-test-'));
  const port = await freePort();
  const url = `http://127.0.0.1:${port}`;
  const adminToken = crypto.randomBytes(32).toString('base64url');
  const encryptionKey = crypto.randomBytes(32);
  const child = spawn(process.execPath, [serverPath], {
    cwd: path.join(__dirname, '..'),
    env: {
      ...process.env,
      NODE_ENV: 'development',
      HOST: '127.0.0.1',
      PORT: String(port),
      STORAGE_BACKEND: 'file',
      DATA_DIR: dataDir,
      DATA_ENCRYPTION_KEY: encryptionKey.toString('base64'),
      SUNWISE_ADMIN_TOKEN: adminToken,
      SUNWISE_PUBLIC_BUSINESS_JSON: JSON.stringify({
        registeredName: 'Sunwise Test Ltd', registrationNumber: 'RC-TEST-1', businessAddress: '1 Test Road',
        contactEmail: 'support@example.test', whatsappE164: '+2348000000000',
        privacyUrl: 'https://example.test/privacy', termsUrl: 'https://example.test/terms'
      }),
      PUBLIC_ORIGIN: ''
    },
    stdio: ['ignore', 'pipe', 'pipe']
  });
  child.__output = '';
  child.stdout.setEncoding('utf8').on('data', chunk => { child.__output += chunk; });
  child.stderr.setEncoding('utf8').on('data', chunk => { child.__output += chunk; });

  try {
    await waitForServer(url, child);
    let response = await fetch(`${url}/api/public/pricing`);
    assert.equal(response.status, 200);
    assert.deepEqual((await response.json()).pricing, { ...DEFAULT_PRICING });

    response = await fetch(`${url}/api/admin/config/pricing`, {
      method: 'PUT', headers: { 'Content-Type': 'application/json', Authorization: 'Bearer wrong-token' },
      body: JSON.stringify({ ...DEFAULT_PRICING })
    });
    assert.equal(response.status, 401);

    const pricing = { ...DEFAULT_PRICING, free_max_active_projects: 4 };
    response = await fetch(`${url}/api/admin/config/pricing`, {
      method: 'PUT', headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${adminToken}` },
      body: JSON.stringify(pricing)
    });
    assert.equal(response.status, 200, await response.text());
    response = await fetch(`${url}/api/public/pricing`);
    assert.deepEqual((await response.json()).pricing, pricing);

    response = await fetch(`${url}/api/register`, {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ name: 'Plan Admin Test', email: `plan-${crypto.randomUUID()}@example.test`, password: 'test-only long password phrase' })
    });
    const registrationText = await response.text();
    assert.equal(response.status, 201, registrationText);
    const registration = JSON.parse(registrationText);
    const installerId = registration.installer.id;
    const sessionCookie = response.headers.get('set-cookie').split(';')[0];

    response = await fetch(`${url}/api/admin/installers/${installerId}/plan`, {
      method: 'PUT', headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${adminToken}` },
      body: JSON.stringify({ plan: 'pro', paidThrough: isoDayOffset(10) })
    });
    assert.equal(response.status, 200, await response.text());

    response = await fetch(`${url}/api/workspace`, { headers: { Cookie: sessionCookie } });
    const workspace = await response.json();
    assert.equal(workspace.plan, 'pro');
    assert.equal(workspace.projectQuota.limit, null); // Pro has no finite cap.
    assert.equal(workspace.billing.monthlyPriceKobo, DEFAULT_PRICING.pro_monthly_kobo);
    assert.equal(workspace.billing.supportWhatsAppE164, '+2348000000000');
    assert.equal(workspace.billing.supportEmail, 'support@example.test');

    response = await fetch(`${url}/api/admin/installers/${installerId}/plan`, {
      method: 'PUT', headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${adminToken}` },
      body: JSON.stringify({ plan: 'pro', paidThrough: isoDayOffset(-1) })
    });
    assert.equal(response.status, 200, await response.text());
    response = await fetch(`${url}/api/workspace`, { headers: { Cookie: sessionCookie } });
    const downgraded = await response.json();
    assert.equal(downgraded.plan, 'free');
    assert.equal(downgraded.accountPlan, 'pro');
    assert.equal(downgraded.projectQuota.limit, 4);
    assert.equal(downgraded.workspace.projects.length, 0);

    response = await fetch(`${url}/api/admin/installers/${installerId}/plan`, {
      method: 'PUT', headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${adminToken}` },
      body: JSON.stringify({ plan: 'pro', paidThrough: isoDayOffset(2), confirmed: true })
    });
    assert.equal(response.status, 400);

    const stored = decodeStore(fs.readFileSync(path.join(dataDir, 'store.json'), 'utf8'), encryptionKey, { requireEncryption: true });
    assert.equal(stored.platformAdminAudit.filter(entry => entry.action === 'pricing_config_changed').length, 1);
    assert.equal(stored.platformAdminAudit.filter(entry => entry.action === 'installer_plan_changed').length, 2);
  } finally {
    if (child.exitCode === null) child.kill('SIGTERM');
    await new Promise(resolve => {
      if (child.exitCode !== null) resolve();
      else child.once('exit', resolve);
    });
    fs.rmSync(dataDir, { recursive: true, force: true });
  }
});
