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

test('datasheet lookup is authenticated, consent-gated, cited, and read-only', async () => {
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'sunwise-datasheet-api-'));
  const encryptionKey = randomBytes(32);
  const sessionToken = randomBytes(32).toString('base64url');
  const installerId = '4ed9f92b-974c-4d44-9b28-5b6f804c6393';
  let providerRequest;
  let providerRateLimited = false;
  let providerRetryAfter = 37;
  let inputTokenCount = 200;
  let tokenCountRequests = 0;
  let providerGenerationCount = 0;
  const responseModel = {
    modelMatch: true, matchedModel: 'Hybrid X 5K', evidence: 'The manufacturer source lists Hybrid X 5K and 48 V.', confidence: 0.83,
    specs: { ratedVa: 5000, surgeVa: 10000, systemV: 48, vdcMax: 500, mpptMin: 120, mpptMax: 450, nMppt: 2, maxIscPerMppt: 30, maxPvInputW: 6000 }
  };
  const provider = http.createServer((req, res) => {
    const chunks = [];
    req.on('data', chunk => chunks.push(chunk));
    req.on('end', () => {
      const requestBody = JSON.parse(Buffer.concat(chunks).toString());
      if (new URL(req.url, 'http://provider.test').pathname.endsWith('/input_tokens')) {
        tokenCountRequests += 1;
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ input_tokens: inputTokenCount }));
        return;
      }
      if (providerRateLimited) {
        res.writeHead(429, { 'Content-Type': 'application/json', 'Retry-After': String(providerRetryAfter) });
        res.end(JSON.stringify({ error: { message: 'Token rate limit reached.', type: 'tokens', code: 'rate_limit_exceeded' } }));
        return;
      }
      providerGenerationCount += 1;
      providerRequest = requestBody;
      const text = JSON.stringify(responseModel);
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({
        status: 'completed', output_text: text,
        usage: { input_tokens: 1000, output_tokens: 100 },
        tool_usage: { web_search: { num_requests: 1 } },
        output: [
          { type: 'web_search_call', action: { sources: [{ url: 'https://manufacturer.example/hybrid-x-5k.pdf', title: 'Hybrid X 5K datasheet' }] } },
          { type: 'message', content: [{ type: 'output_text', text, annotations: [{ type: 'url_citation', url: 'https://manufacturer.example/hybrid-x-5k.pdf', title: 'Hybrid X 5K datasheet' }] }] }
        ]
      }));
    });
  });
  await new Promise(resolve => provider.listen(0, '127.0.0.1', resolve));
  const mockEndpoint = `http://127.0.0.1:${provider.address().port}/v1/responses`;
  const port = await freePort();
  const url = `http://127.0.0.1:${port}`;
  fs.writeFileSync(path.join(dataDir, 'store.json'), encodeStore({
    installers: [{ id: installerId, name: 'Test Installer', email: 'installer@example.test', workspace: { projects: [], catalog: [], invoices: [] } }],
    sessions: [{ hash: createHash('sha256').update(sessionToken).digest('hex'), installerId, expires: Date.now() + 60_000 }]
  }, encryptionKey), { mode: 0o600 });
  const child = spawn(process.execPath, [serverPath], {
    cwd: path.join(__dirname, '..'),
    env: {
      ...process.env, NODE_ENV: 'test', HOST: '127.0.0.1', PORT: String(port),
      STORAGE_BACKEND: 'file', DATA_DIR: dataDir, DATABASE_URL: '', TEST_POSTGRES_URL: '',
      DATA_ENCRYPTION_KEY: encryptionKey.toString('base64'), PUBLIC_ORIGIN: '',
      OPENAI_API_KEY: 'test-provider-key', OPENAI_MODEL: 'gpt-6-luna', OPENAI_SEARCH_MODEL: 'test-search-model', OPENAI_TEST_ENDPOINT: mockEndpoint,
      OPENAI_DAILY_BUDGET_USD: '1',
      OPENAI_COST_RATES_JSON: JSON.stringify({ 'test-search-model': { inputUsdPerMillion: '0.10', outputUsdPerMillion: '0.50', webSearchUsdPerCall: '0.01' } })
    },
    stdio: ['ignore', 'pipe', 'pipe']
  });
  child.__output = '';
  child.stdout.setEncoding('utf8').on('data', chunk => { child.__output += chunk; });
  child.stderr.setEncoding('utf8').on('data', chunk => { child.__output += chunk; });
  const headers = { Cookie: `sunwise_session=${sessionToken}`, Origin: url, 'Content-Type': 'application/json' };
  const item = { category: 'Inverter', brand: 'Sunwise Test', model: 'Hybrid X 5K', capacity: 5, unit: 'kVA' };

  try {
    await waitForServer(url, child);
    let response = await fetch(`${url}/api/catalog/datasheet-lookup`, { method: 'POST', headers, body: JSON.stringify({ ...item, consent: false }) });
    assert.equal(response.status, 400);
    response = await fetch(`${url}/api/catalog/datasheet-lookup`, { method: 'POST', headers, body: JSON.stringify({ ...item, category: 'Mounting hardware', consent: true }) });
    assert.equal(response.status, 400);
    assert.equal(providerRequest, undefined, 'invalid and unconsented requests must not reach the AI provider');
    assert.equal(tokenCountRequests, 0, 'invalid and unconsented requests must not call the token-count endpoint');

    response = await fetch(`${url}/api/catalog/datasheet-lookup`, { method: 'POST', headers, body: JSON.stringify({ ...item, consent: true, price: 999999, cost: 123456 }) });
    assert.equal(response.status, 200);
    const result = await response.json();
    assert.equal(result.proposal.modelMatch, true);
    assert.equal(result.proposal.specs.ratedVa, 5000);
    assert.deepEqual(result.proposal.citations, [{ url: 'https://manufacturer.example/hybrid-x-5k.pdf', title: 'Hybrid X 5K datasheet' }]);
    assert.equal(providerRequest.model, 'test-search-model');
    assert.deepEqual(providerRequest.tools, [{ type: 'web_search', search_context_size: 'medium' }]);
    assert.equal(providerRequest.tool_choice, 'required');
    assert.equal(providerRequest.max_tool_calls, 1);
    assert.equal(tokenCountRequests, 1);
    assert.equal(providerGenerationCount, 1);
    assert.equal(providerRequest.store, false);
    const submittedPrompt = JSON.stringify(providerRequest.input);
    assert.match(submittedPrompt, /Hybrid X 5K/);
    assert.doesNotMatch(submittedPrompt, /999999|123456/);
    assert.doesNotMatch(submittedPrompt, /price|cost/i);

    response = await fetch(`${url}/api/catalog/datasheet-lookup`, { method: 'POST', headers, body: JSON.stringify({ ...item, category: 'Solar Panel', consent: true }) });
    assert.equal(response.status, 200);
    assert.equal((await response.json()).category, 'Solar panel');
    assert.equal(providerGenerationCount, 2, 'saved title-case inventory categories must pass validation and reach the provider');

    response = await fetch(`${url}/api/catalog/datasheet-lookup`, { method: 'POST', headers, body: JSON.stringify({ ...item, consent: true }) });
    assert.equal(response.status, 200);
    assert.equal(providerGenerationCount, 3);

    providerRateLimited = true;
    response = await fetch(`${url}/api/catalog/datasheet-lookup`, { method: 'POST', headers, body: JSON.stringify({ ...item, consent: true }) });
    assert.equal(response.status, 503);
    assert.equal(response.headers.get('retry-after'), '37');
    const retryLimited = await response.json();
    assert.equal(retryLimited.retryAfterSeconds, 37);
    assert.match(retryLimited.error, /try again in about 37 seconds/i);
    providerRetryAfter = 86_400;
    response = await fetch(`${url}/api/catalog/datasheet-lookup`, { method: 'POST', headers, body: JSON.stringify({ ...item, consent: true }) });
    assert.equal(response.status, 503);
    assert.equal(response.headers.get('retry-after'), '86400');
    const dayLimited = await response.json();
    assert.equal(dayLimited.retryAfterSeconds, 86_400);
    assert.match(dayLimited.error, /try again in about 1 day/i);
    providerRateLimited = false;

    inputTokenCount = 144_001;
    response = await fetch(`${url}/api/catalog/datasheet-lookup`, { method: 'POST', headers, body: JSON.stringify({ ...item, model: 'Different Hybrid 5K', consent: true }) });
    assert.equal(response.status, 503);
    assert.equal(providerGenerationCount, 3, 'a request that could cross the long-context price tier must fail before generation');
    const storeResponse = await fetch(`${url}/api/workspace`, { headers: { Cookie: headers.Cookie, Origin: url } });
    if (storeResponse.ok) {
      const workspace = await storeResponse.json();
      assert.deepEqual(workspace.workspace?.catalog || [], [], 'lookup must not write inventory records');
    }
  } finally {
    child.kill('SIGTERM');
    await new Promise(resolve => child.once('exit', resolve));
    await new Promise(resolve => provider.close(resolve));
    fs.rmSync(dataDir, { recursive: true, force: true });
  }
});
