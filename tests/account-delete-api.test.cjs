'use strict';

const assert = require('node:assert/strict');
const { createHash, randomBytes } = require('node:crypto');
const { spawn } = require('node:child_process');
const fs = require('node:fs');
const net = require('node:net');
const os = require('node:os');
const path = require('node:path');
const test = require('node:test');
const { encodeStore, decodeStore } = require('../store-crypto');
const { createPasswordCredential } = require('../server/security');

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

test('account deletion requires password and exact confirmation, protects KYC reviewer, and removes only the owner account', async () => {
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'sunwise-account-delete-'));
  const port = await freePort();
  const url = `http://127.0.0.1:${port}`;
  const encryptionKey = randomBytes(32);
  const installerId = '7bdcb7e3-b326-409f-9784-0ff4deacdbaa';
  const reviewerId = '62f8e57d-fb70-4e4e-a235-2db2d4f62b9f';
  const password = 'account deletion test password';
  const credential = await createPasswordCredential(password);
  const sessionToken = randomBytes(32).toString('base64url');
  const reviewerToken = randomBytes(32).toString('base64url');
  const session = token => ({ hash: createHash('sha256').update(token).digest('hex'), installerId: token === sessionToken ? installerId : reviewerId, expires: Date.now() + 60_000 });

  fs.writeFileSync(path.join(dataDir, 'store.json'), encodeStore({
    installers: [
      { id: installerId, name: 'Delete Test Installer', email: 'delete-me@example.test', ...credential,
        workspace: { projects: [{ id: 'private-project' }], invoices: [], catalog: [] },
        kyc: { status: 'Pending verification', documents: [{ slot: 'front', data: { encrypted: 'private-id' } }] } },
      { id: reviewerId, name: 'Protected Reviewer', email: 'reviewer@example.test', ...credential,
        workspace: { projects: [], invoices: [], catalog: [] } }
    ],
    sessions: [session(sessionToken), session(reviewerToken)],
    events: [
      { installerKey: createHash('sha256').update(`sunwise-analytics-v1:installerId:${installerId}`).digest('hex'), kind: 'login' },
      { installerKey: createHash('sha256').update(`sunwise-analytics-v1:installerId:${reviewerId}`).digest('hex'), kind: 'login' }
    ],
    referrals: [{ referrerId: installerId, referredId: reviewerId }, { referrerId: reviewerId, referredId: 'another-installer' }]
  }, encryptionKey), { mode: 0o600 });

  const child = spawn(process.execPath, [serverPath], {
    cwd: path.join(__dirname, '..'),
    env: { ...process.env, NODE_ENV: 'test', HOST: '127.0.0.1', PORT: String(port),
      STORAGE_BACKEND: 'file', DATA_DIR: dataDir, DATABASE_URL: '', TEST_POSTGRES_URL: '',
      DATA_ENCRYPTION_KEY: encryptionKey.toString('base64'), KYC_REVIEWER_INSTALLER_ID: reviewerId },
    stdio: ['ignore', 'pipe', 'pipe']
  });
  child.__output = '';
  child.stdout.setEncoding('utf8').on('data', chunk => { child.__output += chunk; });
  child.stderr.setEncoding('utf8').on('data', chunk => { child.__output += chunk; });

  try {
    await waitForServer(url, child);
    const remove = (token, body) => fetch(`${url}/api/account/delete`, {
      method: 'POST', headers: { Origin: url, Cookie: `sunwise_session=${token}`, 'Content-Type': 'application/json' },
      body: JSON.stringify(body)
    });

    let response = await remove(sessionToken, { currentPassword: password, confirmation: 'DELETE ACCOUNT' });
    assert.equal(response.status, 400, `${await response.clone().text()}\n${child.__output}`);
    response = await remove(sessionToken, { currentPassword: 'wrong password', confirmation: 'DELETE MY ACCOUNT' });
    assert.equal(response.status, 401);
    response = await remove(reviewerToken, { currentPassword: password, confirmation: 'DELETE MY ACCOUNT' });
    assert.equal(response.status, 403);

    response = await remove(sessionToken, { currentPassword: password, confirmation: 'DELETE MY ACCOUNT' });
    assert.equal(response.status, 200, await response.clone().text());
    assert.match(response.headers.get('set-cookie') || '', /Max-Age=0/);
    assert.equal((await response.json()).mediaCleanupPending, false);

    const stored = decodeStore(fs.readFileSync(path.join(dataDir, 'store.json'), 'utf8'), encryptionKey, { requireEncryption: true });
    assert.deepEqual(stored.installers.map(item => item.id), [reviewerId]);
    assert.deepEqual(stored.sessions.map(item => item.installerId), [reviewerId]);
    assert.deepEqual(stored.events.map(item => item.installerKey), [createHash('sha256').update(`sunwise-analytics-v1:installerId:${reviewerId}`).digest('hex')]);
    assert.deepEqual(stored.referrals, [{ referrerId: reviewerId, referredId: 'another-installer' }]);
    response = await fetch(`${url}/api/me`, { headers: { Cookie: `sunwise_session=${sessionToken}` } });
    assert.equal(response.status, 401, 'deleted sessions must no longer authenticate');
    response = await fetch(`${url}/api/me`, { headers: { Cookie: `sunwise_session=${reviewerToken}` } });
    assert.equal(response.status, 200, 'the reviewer and their session must remain intact');
  } finally {
    child.kill();
    fs.rmSync(dataDir, { recursive: true, force: true });
  }
});
