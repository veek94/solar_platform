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
const { decodeStore, encodeStore } = require('../store-crypto');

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

test('manual Ask Sunwise survey drafts require consent, stay tenant-scoped, and never create a project', async () => {
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'sunwise-agent-survey-api-'));
  const port = await freePort();
  const surveyDraft = {
    projectName: 'Ajah home', city: 'Ajah', state: 'Lagos', type: 'Residential',
    backupWindow: { start: 18, end: 6 },
    appliances: [
      { name: 'Freezer', qty: 2, watts: 180, hoursPerDay: 8, backupHours: 5 },
      { name: 'TV', qty: 1, watts: null, hoursPerDay: 5, backupHours: 3 }
    ]
  };
  let generatedRequest;
  let aiGenerationCount = 0;
  let tokenCountCallCount = 0;
  const aiMock = http.createServer((req, res) => {
    let body = '';
    req.setEncoding('utf8');
    req.on('data', chunk => { body += chunk; });
    req.on('end', () => {
      const parsed = JSON.parse(body);
      res.writeHead(200, { 'Content-Type': 'application/json' });
      if (req.url.endsWith('/input_tokens')) { tokenCountCallCount++;res.end(JSON.stringify({ input_tokens: 80 })); return; }
      aiGenerationCount++;
      generatedRequest = parsed;
      res.end(JSON.stringify({ status: 'completed', output_text: JSON.stringify(surveyDraft), usage: { input_tokens: 80, output_tokens: 120 } }));
    });
  });
  await new Promise((resolve, reject) => aiMock.listen(0, '127.0.0.1', error => error ? reject(error) : resolve()));
  const aiPort = aiMock.address().port;
  const url = `http://127.0.0.1:${port}`;
  const encryptionKey = randomBytes(32);
  const firstToken = randomBytes(32).toString('base64url');
  const secondToken = randomBytes(32).toString('base64url');
  const firstId = '6c257abc-13d9-46e5-81da-2ca64c89d2c7';
  const secondId = '535fc888-8e2f-46e0-97f8-d5bcb45ca782';
  fs.writeFileSync(path.join(dataDir, 'store.json'), encodeStore({
    installers: [
      { id: firstId, name: 'Installer One', email: 'one@example.test', workspace: { projects: [
        { id: 'prior-survey-1', name: 'Ajah prior survey', createdAt: '2026-12-19T10:00:00.000Z', appliances: [{ name: 'TV', watts: 90 }] }
      ], catalog: [], invoices: [] } },
      { id: secondId, name: 'Installer Two', email: 'two@example.test', workspace: { projects: [], catalog: [], invoices: [] } }
    ],
    sessions: [
      { hash: createHash('sha256').update(firstToken).digest('hex'), installerId: firstId, expires: Date.now() + 60_000 },
      { hash: createHash('sha256').update(secondToken).digest('hex'), installerId: secondId, expires: Date.now() + 60_000 }
    ]
  }, encryptionKey), { mode: 0o600 });
  const child = spawn(process.execPath, [path.join(__dirname, '..', 'server.js')], {
    cwd: path.join(__dirname, '..'),
    env: {
      ...process.env, NODE_ENV: 'test', HOST: '127.0.0.1', PORT: String(port),
      STORAGE_BACKEND: 'file', DATA_DIR: dataDir, DATABASE_URL: '', TEST_POSTGRES_URL: '',
      DATA_ENCRYPTION_KEY: encryptionKey.toString('base64'), PUBLIC_ORIGIN: '',
      OPENAI_DAILY_BUDGET_USD: '100', OPENAI_INSTALLER_DAILY_BUDGET_USD: '100',
      OPENAI_COST_RATES_JSON: JSON.stringify({ 'gpt-6-luna': { inputUsdPerMillion: '2', outputUsdPerMillion: '10' } }),
      OPENAI_API_KEY: 'test-openai-key', OPENAI_TEST_ENDPOINT: `http://127.0.0.1:${aiPort}/v1/responses`
    },
    stdio: ['ignore', 'pipe', 'pipe']
  });
  child.__output = '';
  child.stdout.setEncoding('utf8').on('data', chunk => { child.__output += chunk; });
  child.stderr.setEncoding('utf8').on('data', chunk => { child.__output += chunk; });
  const headersFor = token => ({ Cookie: `sunwise_session=${token}`, Origin: url, 'Content-Type': 'application/json' });

  try {
    await waitForServer(url, child);
    const notes = 'Ajah home in Lagos, residential. Backup runs from 6pm to 6am. Two freezers, 180 watts each; run 8 hours daily and 5 hours during backup.';
    let response = await fetch(`${url}/api/copilot/survey-drafts`, {
      method: 'POST', headers: headersFor(firstToken), body: JSON.stringify({ notes })
    });
    assert.equal(response.status, 403, 'notes cannot be sent to the model before consent');

    response = await fetch(`${url}/api/copilot/consent`, {
      method: 'POST', headers: headersFor(firstToken), body: JSON.stringify({ accepted: true })
    });
    assert.equal(response.status, 200);
    response = await fetch(`${url}/api/copilot/survey-drafts`, {
      method: 'POST', headers: headersFor(firstToken), body: JSON.stringify({ notes, extra: 'reject' })
    });
    assert.equal(response.status, 400, 'unknown request fields are rejected');
    response = await fetch(`${url}/api/copilot/survey-drafts`, {
      method: 'POST', headers: headersFor(firstToken), body: JSON.stringify({ notes })
    });
    assert.equal(response.status, 200);
    const result = await response.json();
    assert.ok(result.id);
    assert.equal(result.draft.appliances[0].qty, 2);
    assert.deepEqual(result.draft.backupWindow, { start: 18, end: 6 });
    assert.ok(result.missing.includes('customer name'), 'customer identity remains for manual entry');
    assert.ok(result.missing.includes('installation address'));
    assert.equal(result.draft.appliances[0].watts, 180, 'a wattage stated in the current notes is not replaced by history');
    assert.equal(result.draft.appliances[1].watts, 90, 'missing wattage is suggested from the installer’s latest saved survey');
    assert.deepEqual(result.wattageDefaults, [{
      applianceIndex: 1, applianceName: 'TV', watts: 90,
      sourceProjectName: 'Ajah prior survey', sourceProjectCreatedAt: '2026-12-19T10:00:00.000Z'
    }]);
    response = await fetch(`${url}/api/copilot/survey-drafts`, {
      method: 'POST', headers: headersFor(firstToken), body: JSON.stringify({ notes })
    });
    assert.equal(response.status, 200, 'an identical extraction retry still returns a fresh reviewable draft');
    assert.notEqual((await response.json()).id, result.id, 'draft records remain distinct even when the extraction is reused');
    assert.equal(aiGenerationCount, 1, 'identical survey extraction does not call or pay the AI provider twice');
    assert.equal(tokenCountCallCount, 1, 'a cache hit skips the provider token-count request as well');
    assert.match(generatedRequest.instructions, /untrusted data/);
    assert.match(generatedRequest.instructions, /Do not extract or return customer names/);
    assert.match(generatedRequest.instructions, /backupWindow\.start and backupWindow\.end/);
    assert.deepEqual(generatedRequest.text.format.schema.properties, require('../server/agent-survey').surveyNoteSchema.properties);

    response = await fetch(`${url}/api/copilot/survey-drafts/${result.id}`, { headers: headersFor(firstToken) });
    assert.equal(response.status, 200);
    assert.equal((await response.json()).draft.projectName, 'Ajah home');
    response = await fetch(`${url}/api/copilot/consent`, {
      method: 'POST', headers: headersFor(secondToken), body: JSON.stringify({ accepted: true })
    });
    assert.equal(response.status, 200);
    response = await fetch(`${url}/api/copilot/survey-drafts/${result.id}`, { headers: headersFor(secondToken) });
    assert.equal(response.status, 404, 'another installer cannot read the draft');

    const saved = decodeStore(fs.readFileSync(path.join(dataDir, 'store.json'), 'utf8'), encryptionKey);
    assert.equal(saved.installers[0].workspace.projects.length, 1, 'preparing a draft never creates another project');
    assert.equal(saved.installers[0].workspace.invoices.length, 0);
    const persisted = saved.installers[0].copilot.surveyDrafts[0];
    assert.equal(JSON.stringify(persisted).includes(notes), false, 'raw pasted notes are not retained');
    assert.equal(persisted.draft.customerName, undefined, 'draft records do not contain customer names');
    assert.equal(persisted.draft.customerPhone, undefined, 'draft records do not contain customer phone numbers');
    assert.equal(persisted.draft.address, undefined, 'draft records do not contain customer addresses');
    assert.equal(saved.installers[0].aiResponseCache.length, 1, 'the cache is scoped to the installer and stores one response');
    assert.equal(JSON.stringify(saved.installers[0].aiResponseCache).includes(notes), false, 'the raw survey notes are represented only by a hash');
    assert.equal(saved.installers[1].aiResponseCache, undefined, 'another installer has no access to this extraction cache');

    response = await fetch(`${url}/api/copilot/consent`, {
      method: 'POST', headers: headersFor(firstToken), body: JSON.stringify({ accepted: false })
    });
    assert.equal(response.status, 200);
    response = await fetch(`${url}/api/copilot/survey-drafts/${result.id}`, { headers: headersFor(firstToken) });
    assert.equal(response.status, 403, 'revoking consent removes draft access with the saved copilot data');
    const revoked = decodeStore(fs.readFileSync(path.join(dataDir, 'store.json'), 'utf8'), encryptionKey);
    assert.equal(revoked.installers[0].aiResponseCache, undefined, 'revoking consent clears cached model output');
  } finally {
    child.kill();
    fs.rmSync(dataDir, { recursive: true, force: true });
    await new Promise(resolve => aiMock.close(resolve));
  }
});
