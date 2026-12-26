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
  const admin = randomBytes(32).toString("hex");
  const token = randomBytes(32).toString('base64url');
  const installerId = 'ad707297-846d-4eae-b926-181762cbfd91';
  let slowNextGeneration = true;
  let generationCount = 0;
  let successfulRequestBody;
  let providerError;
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
      if (providerError) {
        res.writeHead(429, { 'Content-Type': 'application/json', 'Retry-After': providerError.retry || '17' });
        res.end(JSON.stringify({ error: providerError }));
        return;
      }
      const shouldDelay = slowNextGeneration;
      const finish = () => {
        if (res.destroyed) return;
        if (!shouldDelay) successfulRequestBody = JSON.parse(body);
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({
          status: 'completed', output_text: JSON.stringify({ items: shouldDelay ? [] : [{
            category: 'Solar panel', brand: 'SolarCo', name: 'Panel 600', spec: '600 W', capacity: 600, unit: 'W', warrantyYears: null,
            purchaseCost: 20000, sellingPrice: null,
            sourceText: 'supplier-prices.csv row 2; panel-datasheet.csv page 1',
            priceSourceText: 'supplier-prices.csv row 2, supplier/unit cost NGN 20,000',
            datasheetSourceText: 'panel-datasheet.csv page 1, 600 W', confidence: 0.96, technicalSpecsJson: '{}'
          }] }),
          usage: { input_tokens: 100, output_tokens: 10 }
        }));
      };
      if (shouldDelay) {
        slowNextGeneration = false;
        setTimeout(finish, timeoutMs + 250);
      } else finish();
    });
  });
  await new Promise((resolve, reject) => aiMock.listen(0, '127.0.0.1', error => error ? reject(error) : resolve()));
  const aiPort = aiMock.address().port;
  const url = `http://127.0.0.1:${port}`;
  fs.writeFileSync(path.join(dataDir, 'store.json'), encodeStore({
    installers: [{ id: installerId, name: 'Installer', email: 'installer@example.test', workspace: { projects: [], catalog: [
      { id: 'private-panel-inventory-id', category: 'Solar panel', brand: 'SolarCo', name: 'Panel 600' },
      { id: 'unrelated-panel-id', category: 'Solar panel', brand: 'OtherCo', name: 'Panel 600' }
    ], invoices: [] } }],
    sessions: [{ hash: createHash('sha256').update(token).digest('hex'), installerId, expires: Date.now() + 60_000 }]
  }, encryptionKey), { mode: 0o600 });
  const child = spawn(process.execPath, [path.join(__dirname, '..', 'server.js')], {
    cwd: path.join(__dirname, '..'),
    env: {
      ...process.env, SUNWISE_ADMIN_TOKEN: admin, NODE_ENV: 'test', HOST: '127.0.0.1', PORT: String(port),
      STORAGE_BACKEND: 'file', DATA_DIR: dataDir, DATABASE_URL: '', TEST_POSTGRES_URL: '',
      DATA_ENCRYPTION_KEY: encryptionKey.toString('base64'), PUBLIC_ORIGIN: '',
      CATALOG_IMPORT_TIMEOUT_MS: String(timeoutMs),
      SUNWISE_AI_MONTHLY_JSON: JSON.stringify({ koboPerUsd: 150000, capsKobo: { free: 100000, pro: 200000, founding: 200000 } }),
      OPENAI_MODEL: 'gpt-6-luna',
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
    files: [
      { role: 'combined', name: 'supplier-prices.csv', contentType: 'text/csv', data: Buffer.from('brand,model,price\nSolarCo,Panel 600,20000').toString('base64') },
      { role: 'combined', name: 'panel-datasheet.csv', contentType: 'text/csv', data: Buffer.from('model,watts\nPanel 600,600').toString('base64') }
    ]
  });

  try {
    await waitForServer(url, child);
    const status = await (await fetch(`${url}/api/copilot/status`, { headers })).json();
    assert.equal(status.monthlySpendConfigured, true);
    assert.equal(status.configured, true);
    assert.equal(status.catalogAiAllowed, false);
    const submitImport = () => fetch(url + '/api/catalog/import-preview', { method: 'POST', headers, body });
    const assign = async (plan, paidThrough) => {
      const result = await fetch(url + '/api/admin/installers/' + installerId + '/plan', {
        method: 'PUT', headers: {...headers, Authorization:'Bearer '+admin}, body: JSON.stringify({plan,paidThrough})
      });
      assert.equal(result.status,200);
      return (await (await fetch(url + '/api/copilot/status',{ headers })).json()).catalogAiAllowed;
    };
    assert.equal((await submitImport()).status,403);
    assert.equal(generationCount,0);
    assert.equal(await assign('pro','2099-01-01'),true);
    let response = await submitImport();
    assert.equal(response.status, 504);
    const timeout = await response.json();
    assert.equal(timeout.code, 'catalog_preview_timeout');
    assert.match(timeout.error, /retry it or review the parts already extracted/);

    response = await fetch(`${url}/api/catalog/import-preview`, { method: 'POST', headers, body });
    assert.equal(response.status, 200);
    const result = await response.json();
    assert.equal(result.items.length, 1);
    assert.equal(result.items[0].purchaseCost, 20000);
    assert.equal(result.items[0].duplicateId, 'private-panel-inventory-id');
    assert.match(result.items[0].priceSourceText, /supplier-prices\.csv/);
    assert.match(result.items[0].datasheetSourceText, /panel-datasheet\.csv/);
    const inputText = successfulRequestBody.input.flatMap(item => item.content || []).filter(item => item.type === 'input_text').map(item => item.text).join('\n');
    assert.match(inputText, /supplier-prices\.csv/);
    assert.match(inputText, /panel-datasheet\.csv/);
    assert.doesNotMatch(inputText, /private-panel-inventory-id|unrelated-panel-id|Existing inventory for exact matching/);
    assert.equal(generationCount, 2, 'timed-out extraction is not cached, and a later attempt can succeed');
    for (const asset of ['/catalog-pdf-worker.js', '/vendor/pdf-lib.min.js']) {
      const assetResponse = await fetch(url + asset);
      assert.equal(assetResponse.status, 200);
      assert.match(assetResponse.headers.get('content-type'), /javascript/);
      assert.ok((await assetResponse.text()).length > 100);
    }
    const changed = JSON.parse(body);
    changed.files[0].name = 'second.csv';
    const submit = id => fetch(`${url}/api/catalog/import-preview`, {
      method: 'POST', headers, body: JSON.stringify({ ...changed, installerId: id })
    });
    assert.equal((await submit('other-workspace')).status, 409);
    providerError = { type: 'tokens', code: 'rate_limit_exceeded', message: 'private' };
    response = await submit(installerId);
    assert.equal(response.status, 503);
    assert.equal(response.headers.get('retry-after'), '17');
    const throttled = await response.json();
    assert.equal(throttled.code, 'catalog_token_limit');
    assert.equal(throttled.retryAfterSeconds, 17);
    assert.doesNotMatch(throttled.error, /quota|private/);
    providerError.retry = '7460';
    response = await submit(installerId);
    assert.match((await response.json()).error, /2 hours 5 minutes/);
    providerError.retry = '86400';
    response = await submit(installerId);
    const daily = await response.json();
    assert.match(daily.error, /24 hours/);
    assert.equal(daily.retryAfterSeconds, 86400);
    providerError = { type: 'insufficient_quota', code: 'insufficient_quota' };
    response = await submit(installerId);
    assert.equal((await response.json()).code, 'provider_quota');
    assert.equal(response.headers.get('retry-after'), null);
    assert.equal(await assign('free',null),false);
    const denied = await submitImport();
    assert.equal(denied.status,403);
    assert.equal((await denied.json()).code,'catalog_ai_paid_plan_required');
  } finally {
    child.kill();
    fs.rmSync(dataDir, { recursive: true, force: true });
    await new Promise(resolve => aiMock.close(resolve));
  }
});
