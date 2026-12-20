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

test('referral API links signup attribution to a one-time first-quote reward', async () => {
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'sunwise-referrals-api-'));
  const port = await freePort();
  const url = `http://127.0.0.1:${port}`;
  const encryptionKey = crypto.randomBytes(32);
  const child = spawn(process.execPath, [serverPath], {
    cwd: path.join(__dirname, '..'),
    env: {
      ...process.env, NODE_ENV: 'development', HOST: '127.0.0.1', PORT: String(port),
      STORAGE_BACKEND: 'file', DATA_DIR: dataDir, DATABASE_URL: '', TEST_POSTGRES_URL: '',
      DATA_ENCRYPTION_KEY: encryptionKey.toString('base64'), PUBLIC_ORIGIN: ''
    },
    stdio: ['ignore', 'pipe', 'pipe']
  });
  child.__output = '';
  child.stdout.setEncoding('utf8').on('data', chunk => { child.__output += chunk; });
  child.stderr.setEncoding('utf8').on('data', chunk => { child.__output += chunk; });

  try {
    await waitForServer(url, child);
    const register = async ({ name, referralCode = '' }) => {
      const response = await fetch(`${url}/api/register`, {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ name, email: `${name.toLowerCase().replaceAll(' ', '-')}-${crypto.randomUUID()}@example.test`, password: 'test-only long password phrase', referralCode })
      });
      const result = await response.json();
      assert.equal(response.status, 201, JSON.stringify(result));
      return { installer: result.installer, cookie: response.headers.get('set-cookie').split(';')[0] };
    };
    const referrer = await register({ name: 'Referral Sender' });
    let response = await fetch(`${url}/api/account/referrals`, { headers: { Cookie: referrer.cookie } });
    assert.equal(response.status, 200);
    const invite = await response.json();
    assert.match(invite.code, /^SW-[A-F0-9]{12}$/);
    assert.equal(invite.total, 0);
    assert.equal(invite.link, `${url}/?mode=register&ref=${invite.code}`);

    const referred = await register({ name: 'Referred Installer', referralCode: invite.code.toLowerCase() });
    response = await fetch(`${url}/api/account/referrals`, { headers: { Cookie: referred.cookie } });
    const referredInvite = await response.json();
    assert.equal(response.status, 200);
    assert.match(referredInvite.code, /^SW-[A-F0-9]{12}$/);
    assert.equal(referredInvite.total, 0);

    const workspace = {
      projects: [{ id: 'first-priced-quote', status: 'Quote ready', items: [{ label: 'Solar package', qty: 1, price: 100000 }] }],
      catalog: [], invoices: [], customCategories: []
    };
    response = await fetch(`${url}/api/workspace`, {
      method: 'PUT', headers: { Cookie: referred.cookie, 'Content-Type': 'application/json' },
      body: JSON.stringify({ baseVersion: 1, workspace })
    });
    assert.equal(response.status, 200, await response.clone().text());
    response = await fetch(`${url}/api/projects/first-priced-quote/customer-link`, { method: 'POST', headers: { Cookie: referred.cookie } });
    assert.equal(response.status, 200, await response.clone().text());
    const customerLink = await response.json();

    response = await fetch(`${url}/api/customer/${customerLink.token}`);
    assert.equal(response.status, 200, await response.clone().text());
    const creditedState = decodeStore(fs.readFileSync(path.join(dataDir, 'store.json'), 'utf8'), encryptionKey, { requireEncryption: true });
    const referrerStored = creditedState.installers.find(item => item.id === referrer.installer.id);
    const referredStored = creditedState.installers.find(item => item.id === referred.installer.id);
    assert.equal(referrerStored.plan, 'pro');
    assert.equal(referredStored.plan, 'pro');
    assert.ok(referrerStored.paidThrough);
    assert.equal(referrerStored.paidThrough, referredStored.paidThrough);
    assert.ok(creditedState.referrals[0].creditedAt);
    assert.equal(creditedState.platformAdminAudit.filter(item => item.action === 'referral_month_credited').length, 2);

    await fetch(`${url}/api/customer/${customerLink.token}`);
    const repeatedState = decodeStore(fs.readFileSync(path.join(dataDir, 'store.json'), 'utf8'), encryptionKey, { requireEncryption: true });
    assert.equal(repeatedState.installers.find(item => item.id === referrer.installer.id).paidThrough, referrerStored.paidThrough);
    response = await fetch(`${url}/api/account/referrals`, { headers: { Cookie: referrer.cookie } });
    const updatedInvite = await response.json();
    assert.equal(updatedInvite.total, 1);
    assert.equal(updatedInvite.credited, 1);
    assert.equal(Object.hasOwn(updatedInvite.referrals[0], 'referredId'), false);
  } finally {
    if (child.exitCode === null) child.kill('SIGTERM');
    await new Promise(resolve => {
      if (child.exitCode !== null) resolve();
      else child.once('exit', resolve);
    });
    fs.rmSync(dataDir, { recursive: true, force: true });
  }
});
