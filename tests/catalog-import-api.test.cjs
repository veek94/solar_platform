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
  const deadline = Date.now() + 10_000;
  while (Date.now() < deadline) {
    if (child.exitCode !== null) throw new Error(`Server exited during startup: ${child.__output}`);
    try { if ((await fetch(`${url}/healthz`)).ok) return; } catch {}
    await new Promise(resolve => setTimeout(resolve, 100));
  }
  throw new Error(`Server did not start: ${child.__output}`);
}

test('catalog import reports a retryable timeout without saving and succeeds when the provider responds', async () => {
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'sunwise-catalog-import-api-'));
  const port = await freePort();
  const timeoutMs = 1000;
  const encryptionKey = randomBytes(32);
  const token = randomBytes(32).toString('base64url');
  const installerId = 'ad707297-846d-4eae-b926-181762cbfd91';
  let slowNextGeneration = true;
  let generationCount = 0;
  const aiMock = http.createServer((req, res) => {
    let body = '';
    req.setEncoding('utf8');
    req.on('data', chunk => { body += chunk; });
    req.on('end', () => {
      if (req.url.endsWith('/input_tokens')) {
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ input_tokens: 100 }));
        return;
      }
      generationCount++;
      const finish = () => {
        if (res.destroyed) return;
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({
          status: 'completed', output_text: JSON.stringify({ items: [] }),
          usage: { input_tokens: 100, output_tokens: 10 }
        }));
      };
      if (slowNextGeneration) {
        slowNextGeneration = false;
        setTimeout(finish, timeoutMs + 250);
      } else finish();
    });
  });
  await new Promise((resolve, reject) => aiMock.listen(0, '127.0.0.1', error => error ? reject(error) : resolve()));
  const aiPort = aiMock.address().port;
  const url = `http://127.0.0.1:${port}`;
  fs.writeFileSync(path.join(dataDir, 'store.json'), encodeStore({
    installers: [{ id: installerId, name: 'Installer', email: 'installer@example.test', workspace: { projects: [], catalog: [], invoices: [] } }],
    sessions: [{ hash: createHash('sha256').update(token).digest('hex'), installerId, expires: Date.now() + 60_000 }]
  }, encryptionKey), { mode: 0o600 });
  const child = spawn(process.execPath, [path.join(__dirname, '..', 'server.js')], {
    cwd: path.join(__dirname, '..'),
    env: {
      ...process.env, NODE_ENV: 'test', HOST: '127.0.0.1', PORT: String(port),
      STORAGE_BACKEND: 'file', DATA_DIR: dataDir, DATABASE_URL: '', TEST_POSTGRES_URL: '',
      DATA_ENCRYPTION_KEY: encryptionKey.toString('base64'), PUBLIC_ORIGIN: '',
      CATALOG_IMPORT_TIMEOUT_MS: String(timeoutMs),
      OPENAI_DAILY_BUDGET_USD: '100', OPENAI_INSTALLER_DAILY_BUDGET_USD: '100',
      OPENAI_COST_RATES_JSON: JSON.stringify({ 'gpt-6-luna': { inputUsdPerMillion: '2', outputUsdPerMillion: '10' } }),
      OPENAI_API_KEY: 'test-openai-key', OPENAI_TEST_ENDPOINT: `http://127.0.0.1:${aiPort}/v1/responses`
    },
    stdio: ['ignore', 'pipe', 'pipe']
  });
  child.__output = '';
  child.stdout.setEncoding('utf8').on('data', chunk => { child.__output += chunk; });
  child.stderr.setEncoding('utf8').on('data', chunk => { child.__output += chunk; });
  const headers = { Cookie: `sunwise_session=${token}`, Origin: url, 'Content-Type': 'application/json' };
  const body = JSON.stringify({
    consent: true,
    files: [{ role: 'prices', name: 'supplier.csv', contentType: 'text/csv', data: Buffer.from('brand,model,price\nSolarCo,Panel 600,20000').toString('base64') }]
  });

  try {
    await waitForServer(url, child);
    let response = await fetch(`${url}/api/catalog/import-preview`, { method: 'POST', headers, body });
    assert.equal(response.status, 504);
    assert.match((await response.json()).error, /No inventory was changed.*split a large catalog/s);

    response = await fetch(`${url}/api/catalog/import-preview`, { method: 'POST', headers, body });
    assert.equal(response.status, 200);
    assert.deepEqual((await response.json()).items, []);
    assert.equal(generationCount, 2, 'timed-out extraction is not cached, and a later attempt can succeed');
  } finally {
    child.kill();
    fs.rmSync(dataDir, { recursive: true, force: true });
    await new Promise(resolve => aiMock.close(resolve));
  }
});
