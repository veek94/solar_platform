const assert = require('node:assert/strict');
const { spawn } = require('node:child_process');
const crypto = require('node:crypto');
const fs = require('node:fs');
const net = require('node:net');
const os = require('node:os');
const path = require('node:path');
const test = require('node:test');
const { encodeStore } = require('../store-crypto');
const { createProductEvent } = require('../server/product-metrics');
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

test('aggregate metrics dashboard requires the configured installer account and returns only aggregate summaries', async () => {
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'sunwise-metrics-api-'));
  const port = await freePort(), url = `http://127.0.0.1:${port}`;
  const encryptionKey = crypto.randomBytes(32), adminId = '00000000-0000-4000-8000-000000000001', userId = '00000000-0000-4000-8000-000000000002';
  const adminToken = crypto.randomBytes(32).toString('base64url'), userToken = crypto.randomBytes(32).toString('base64url');
  const now = new Date();
  const from = new Date(now.getTime() - 30 * 86400000).toISOString().slice(0, 10);
  const to = new Date(now.getTime() + 86400000).toISOString().slice(0, 10);
  const events = [
    createProductEvent('quote_sent', new Date(now.getTime() - 2 * 86400000).toISOString(), { installerId: adminId, projectId: 'project-secret-id' }),
    createProductEvent('quote_accepted', new Date(now.getTime() - 86400000).toISOString(), { installerId: adminId, projectId: 'project-secret-id' })
  ];
  const installer = (id, email) => ({ id, name: 'Test account', email, plan: 'free', businessProfile: {}, version: 1, createdAt: new Date(now.getTime() - 20 * 86400000).toISOString(), workspace: { projects: [], catalog: [], invoices: [], customCategories: [] } });
  const adminPassword = 'synthetic admin password for test';
  const adminCredential = await createPasswordCredential(adminPassword);
  const seeded = {
    installers: [{ ...installer(adminId, 'admin-private@example.test'), ...adminCredential }, installer(userId, 'user-private@example.test')],
    sessions: [
      { hash: crypto.createHash('sha256').update(adminToken).digest('hex'), installerId: adminId, expires: Date.now() + 3600000 },
      { hash: crypto.createHash('sha256').update(userToken).digest('hex'), installerId: userId, expires: Date.now() + 3600000 }
    ], events
  };
  const mediaFolder = path.join(dataDir, 'project-media', crypto.createHash('sha256').update(userId).digest('hex'));
  fs.mkdirSync(mediaFolder, { recursive: true });
  fs.writeFileSync(path.join(mediaFolder, 'synthetic.json'), 'fixture');
  fs.writeFileSync(path.join(dataDir, 'store.json'), encodeStore(seeded, encryptionKey), { mode: 0o600 });
  const child = spawn(process.execPath, [serverPath], {
    cwd: path.join(__dirname, '..'),
    env: { ...process.env, NODE_ENV: 'development', HOST: '127.0.0.1', PORT: String(port), STORAGE_BACKEND: 'file', DATA_DIR: dataDir, DATABASE_URL: '', DATA_ENCRYPTION_KEY: encryptionKey.toString('base64'), SUNWISE_METRICS_ADMIN_INSTALLER_ID: adminId, PUBLIC_ORIGIN: '' },
    stdio: ['ignore', 'pipe', 'pipe']
  });
  child.__output = '';
  child.stdout.setEncoding('utf8').on('data', chunk => { child.__output += chunk; });
  child.stderr.setEncoding('utf8').on('data', chunk => { child.__output += chunk; });
  try {
    await waitForServer(url, child);
    let response = await fetch(`${url}/api/me`, { headers: { Cookie: `sunwise_session=${adminToken}` } });
    assert.equal((await response.json()).platformMetricsAdmin, true);
    response = await fetch(`${url}/api/me`, { headers: { Cookie: `sunwise_session=${userToken}` } });
    assert.equal((await response.json()).platformMetricsAdmin, false);

    response = await fetch(`${url}/api/admin/metrics?from=${from}&to=${to}`, { headers: { Cookie: `sunwise_session=${userToken}` } });
    assert.equal(response.status, 403);
    response = await fetch(`${url}/api/admin/metrics?from=${from}&to=${to}`, { headers: { Cookie: `sunwise_session=${adminToken}` } });
    assert.equal(response.status, 200);
    const result = await response.json();
    assert.equal(result.metrics.length, 8);
    assert.ok(result.metrics.some(metric => metric.key === 'ai_cost_per_active_installer_month' && metric.value === 0));
    assert.ok(result.metrics.some(metric => metric.key === 'quote_to_accepted' && metric.value === 1));
    assert.ok(!JSON.stringify(result).includes('private@example.test'));
    assert.ok(!JSON.stringify(result).includes('project-secret-id'));

    response = await fetch(`${url}/api/admin/metrics?from=${from}&to=${to}&metric=quote_to_accepted`, { headers: { Cookie: `sunwise_session=${adminToken}` } });
    assert.equal(response.status, 200);
    const detail = await response.json();
    assert.ok(detail.trend.length > 0 && detail.trend.length <= 12);
    assert.ok(!JSON.stringify(detail).includes('project-secret-id'));
    response = await fetch(`${url}/api/admin/metrics?from=${from}&to=${to}&metric=quote_to_accepted`, { headers: { Cookie: `sunwise_session=${userToken}` } });
    assert.equal(response.status, 403);
    response = await fetch(`${url}/api/admin/metrics?from=${from}&to=${to}&metric=unknown`, { headers: { Cookie: `sunwise_session=${adminToken}` } });
    assert.equal(response.status, 400);

    response = await fetch(`${url}/api/admin/metrics?from=not-a-date&to=${to}`, { headers: { Cookie: `sunwise_session=${adminToken}` } });
    assert.equal(response.status, 400);

    const operation = { view: 'accounts', from, to };
    const post = (token, body) => fetch(`${url}/api/admin/operations`, {
      method: 'POST', headers: { 'Content-Type': 'application/json', ...(token ? { Cookie: `sunwise_session=${token}` } : {}) },
      body: JSON.stringify(body)
    });
    assert.equal((await post(null, operation)).status, 401);
    assert.equal((await post(userToken, operation)).status, 403);
    response = await post(adminToken, operation);
    assert.equal(response.status, 200);
    const accounts = await response.json();
    assert.equal(accounts.counts.total, 2);
    assert.equal(accounts.accounts.length, 2);
    assert.ok(accounts.accounts.some(account => account.email === 'admin-private@example.test'));
    assert.ok(!JSON.stringify(accounts).includes('project-secret-id'));
    assert.ok(!JSON.stringify(accounts).includes('password'));
    assert.equal(accounts.accounts.find(account => account.id === adminId).canDelete, false);
    assert.equal(accounts.accounts.find(account => account.id === userId).canDelete, true);
    response = await fetch(`${url}/platform-metrics.html`, { redirect: 'manual', headers: { Cookie: `sunwise_session=${userToken}` } });
    assert.equal(response.status, 303);
    assert.equal(response.headers.get('location'), '/workspace');
    response = await fetch(`${url}/platform-metrics.html`, { redirect: 'manual', headers: { Cookie: `sunwise_session=${adminToken}` } });
    assert.equal(response.status, 200);
    response = await post(adminToken, { view: 'traffic', from, to });
    assert.equal(response.status, 200);
    assert.equal((await response.json()).counts.views, 0);
    assert.equal((await post(adminToken, { ...operation, plan: 'invalid' })).status, 400);
    const remove = (token, id, body) => fetch(`${url}/api/admin/accounts/${id}/delete`, {
      method: 'POST', headers: { 'Content-Type': 'application/json', ...(token ? { Cookie: `sunwise_session=${token}` } : {}) },
      body: JSON.stringify(body)
    });
    const confirmation = { adminPassword, confirmationEmail: 'user-private@example.test' };
    assert.equal((await remove(null, userId, confirmation)).status, 401);
    assert.equal((await remove(userToken, userId, confirmation)).status, 403);
    assert.equal((await remove(adminToken, adminId, confirmation)).status, 403);
    assert.equal((await remove(adminToken, userId, { ...confirmation, adminPassword: 'wrong' })).status, 401);
    assert.equal((await remove(adminToken, userId, { ...confirmation, confirmationEmail: 'wrong@example.test' })).status, 400);
    response = await remove(adminToken, userId, confirmation);
    assert.equal(response.status, 200, await response.clone().text());
    assert.equal((await response.json()).mediaCleanupPending, false);
    assert.equal(fs.existsSync(mediaFolder), false);
    assert.equal((await fetch(`${url}/api/me`, { headers: { Cookie: `sunwise_session=${userToken}` } })).status, 401);
    assert.equal((await fetch(`${url}/api/me`, { headers: { Cookie: `sunwise_session=${adminToken}` } })).status, 200);
    response = await post(adminToken, operation);
    assert.equal((await response.json()).counts.total, 1);
  } finally {
    if (child.exitCode === null) child.kill('SIGTERM');
    await new Promise(resolve => {
      if (child.exitCode !== null) resolve();
      else child.once('exit', resolve);
    });
    fs.rmSync(dataDir, { recursive: true, force: true });
  }
});
