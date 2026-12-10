const assert = require('node:assert/strict');
const { spawn } = require('node:child_process');
const { once } = require('node:events');
const fs = require('node:fs/promises');
const http = require('node:http');
const os = require('node:os');
const path = require('node:path');
const { test } = require('node:test');
const { setTimeout: delay } = require('node:timers/promises');
const { calculateDesign } = require('../sizing-core');
const { activeSurveyDrafts, prepareSurveyDraft } = require('../server/agent-survey');
const resources = require('../peak-sun-hours.json');

const survey = {
  name: 'Lekki workshop',
  city: 'Lekki',
  state: 'Lagos',
  type: 'Commercial',
  backupStart: 18,
  backupEnd: 2,
  appliances: [
    { name: 'Water pump', qty: 1, watts: 750, hours: 3, backupHours: 1.5 },
    { name: 'LED light', qty: 6, watts: 12, hours: 6, backupHours: 6 }
  ]
};

test('incomplete or unsupported surveys cannot trigger sizing', () => {
  const result = prepareSurveyDraft({
    ...survey, state: 'Unknown', appliances: [{ name: 'Water pump', qty: 1, watts: null, hours: 3, backupHours: 9 }]
  }, {}, resources, () => assert.fail('Incomplete input reached sizing'));
  assert.equal(result.kind, 'needs_details');
  assert.match(result.reply, /Nigerian state/);
  assert.match(result.reply, /watts each/);
  assert.match(result.reply, /within the backup window/);
  assert.equal(result.design, undefined);
  assert.deepEqual(activeSurveyDrafts({ surveyDrafts: [{ id: 1, expiresAt: 100 }, { id: 2, expiresAt: 101 }] }, 100).map(item => item.id), [2]);
});

test('survey message through the server makes a private draft and matches the website sizing save', { timeout: 35_000 }, async t => {
  const requests = [];
  const provider = http.createServer(async (req, res) => {
    const raw = [];
    for await (const chunk of req) raw.push(chunk);
    const request = JSON.parse(Buffer.concat(raw).toString());
    requests.push(request);
    const message = request.input[0].content;
    const extraction = message === 'missing wattage'
      ? { ...survey, appliances: [{ ...survey.appliances[0], watts: null }] }
      : { ...survey, unsafeAction: 'send_customer_quote', phone: 'private', price: 1 };
    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ output_text: JSON.stringify(extraction) }));
  });
  provider.listen(0, '127.0.0.1');
  await once(provider, 'listening');
  t.after(() => new Promise(resolve => {
    provider.closeAllConnections();
    provider.close(resolve);
  }));

  const socket = http.createServer();
  socket.listen(0, '127.0.0.1');
  await once(socket, 'listening');
  const port = socket.address().port;
  await new Promise(resolve => socket.close(resolve));
  const origin = `http://127.0.0.1:${port}`;
  const dataDir = await fs.mkdtemp(path.join(os.tmpdir(), 'sunwise-agent-test-'));
  const child = spawn(process.execPath, ['server.js'], {
    cwd: path.resolve(__dirname, '..'),
    env: {
      ...process.env, NODE_ENV: 'test', HOST: '127.0.0.1', PORT: String(port), STORAGE_BACKEND: 'file',
      DATA_DIR: dataDir, PUBLIC_ORIGIN: origin, DATA_ENCRYPTION_KEY: '', OPENAI_API_KEY: 'test-key',
      OPENAI_TEST_ENDPOINT: `http://127.0.0.1:${provider.address().port}/responses`, AI_CALLS_HOURLY_LIMIT: '2'
    },
    stdio: ['ignore', 'ignore', 'pipe']
  });
  let errors = '';
  child.stderr.on('data', chunk => { errors += chunk; });
  t.after(async () => {
    if (child.exitCode === null && child.signalCode === null) {
      const exited = once(child, 'exit');
      child.kill();
      await exited;
    }
    await fs.rm(dataDir, { recursive: true, force: true });
  });

  let ready = false;
  for (let i = 0; i < 100 && child.exitCode === null; i++) {
    const response = await fetch(`${origin}/healthz`).catch(() => null);
    if (response?.ok) { ready = true; break; }
    await delay(75);
  }
  assert.ok(ready, `Sunwise failed to start: ${errors}`);

  const request = (pathname, { method = 'GET', cookie = '', body } = {}) =>
    fetch(origin + pathname, {
      method,
      headers: { Cookie: cookie, ...(body && { Origin: origin, 'Content-Type': 'application/json' }) },
      body: body && JSON.stringify(body)
    });

  async function register(name) {
    const response = await request('/api/register', {
      method: 'POST', body: { name, email: `${name}@example.test`, password: 'A-strong-test-passphrase-00' }
    });
    assert.equal(response.status, 201, await response.clone().text());
    return response.headers.get('set-cookie').split(';')[0];
  }
  const owner = await register('InstallerOne');
  const other = await register('InstallerTwo');
  const draftsPath = '/api/copilot/survey-drafts';
  const submit = (cookie, message) => request(draftsPath, { method: 'POST', cookie, body: { message } });
  assert.equal((await submit('', 'intake')).status, 401);
  assert.equal((await submit(owner, 'intake')).status, 403);
  assert.equal(requests.length, 0);

  assert.equal((await request('/api/copilot/consent', { method: 'POST', cookie: owner, body: { accepted: true } })).status, 200);
  const first = await (await request('/api/workspace', { cookie: owner })).json();
  const beforeSave = await request('/api/workspace', {
    method: 'PUT', cookie: owner,
    body: { baseVersion: first.version, workspace: { ...first.workspace, sizingParams: { inverterPowerFactorPct: 90 }, sizingParamsVersion: 'test' } }
  });
  assert.equal(beforeSave.status, 200);

  const incomplete = await submit(owner, 'missing wattage');
  assert.equal(incomplete.status, 200);
  assert.equal((await incomplete.json()).kind, 'needs_details');
  const complete = await submit(owner, 'structured installer survey');
  assert.equal(complete.status, 201, await complete.clone().text());
  const draft = await complete.json();
  assert.match(draft.reviewPath, /^\/workspace#survey-draft=[a-f0-9-]{36}$/);
  assert.equal(draft.survey.psh, resources.states.LAGOS.design);
  assert.equal(draft.survey.designParams.inverterPowerFactorPct, 90);
  assert.equal(draft.survey.appliances[0].surgeMult, 5);
  assert.equal(draft.survey.phone, undefined);
  assert.equal(draft.unsafeAction, undefined);
  assert.equal(draft.price, undefined);
  assert.match(draft.reply, /Review the survey/);
  assert.deepEqual(draft.design.raw, calculateDesign(draft.survey.appliances, draft.survey.psh, draft.survey.designParams, {
    window: draft.survey.backupWindow, profile: draft.survey.loadProfile, offGrid: true
  }).raw);
  assert.equal(requests[0].text.format.name, 'sunwise_survey_intake');
  assert.equal(requests[0].store, false);
  assert.equal(requests[0].tools, undefined);
  assert.equal((await submit(owner, 'over cap')).status, 429);

  const pathToDraft = `${draftsPath}/${draft.id}`;
  assert.equal((await request(pathToDraft)).status, 401);
  await request('/api/copilot/consent', { method: 'POST', cookie: other, body: { accepted: true } });
  assert.equal((await request(pathToDraft, { cookie: other })).status, 404);
  assert.deepEqual(await (await request(pathToDraft, { cookie: owner })).json(), draft);
  const reviewPage = await request(draft.reviewPath.split('#')[0]);
  assert.equal(reviewPage.status, 200);
  assert.match(await reviewPage.text(), /agent-survey-review\.js/);
  assert.equal((await request('/agent-survey-review.js')).status, 200);

  const { workspace, version } = await (await request('/api/workspace', { cookie: owner })).json();
  assert.deepEqual(workspace.projects, first.workspace.projects, 'Preparing a draft must not create a project or quote');
  const saved = await request('/api/workspace', {
    method: 'PUT', cookie: owner,
    body: { baseVersion: version, workspace: {
      ...workspace, projects: [...workspace.projects, { ...draft.survey, id: 'test-review-project', status: 'Quote ready', items: [] }]
    } }
  });
  assert.equal(saved.status, 200, await saved.clone().text());
  const updated = await (await request('/api/workspace', { cookie: owner })).json();
  const confirmed = updated.workspace.projects.find(project => project.id === 'test-review-project');
  assert.deepEqual(confirmed.design, draft.design, 'The confirmed website estimate should match the draft');
  assert.equal((await request('/api/copilot/consent', { method: 'POST', cookie: owner, body: { accepted: false } })).status, 200);
  assert.equal((await request(pathToDraft, { cookie: owner })).status, 404);
});
