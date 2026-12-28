const assert = require('node:assert/strict');
const { once } = require('node:events');
const { execFileSync } = require('node:child_process');
const crypto = require('node:crypto');
const fs = require('node:fs');
const http = require('node:http');
const os = require('node:os');
const path = require('node:path');
const { spawn, spawnSync } = require('node:child_process');
const vm = require('node:vm');
const zlib = require('node:zlib');
const { promisify } = require('node:util');
const { test } = require('node:test');
const { decodeStore, encodeStore } = require('./store-crypto');
const { databaseConfig } = require('./postgres-store');
const dashboardGreeting = require('./dashboard-greeting');

const gunzip = promisify(zlib.gunzip);
const root = __dirname;
const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));

test('password recovery emails a private one-time link and revokes existing sessions', async t => {
  let deliver;
  const delivered = new Promise(resolve => { deliver = resolve; });
  const provider = http.createServer(async (req, res) => {
    let body = '';
    for await (const chunk of req) body += chunk;
    deliver(JSON.parse(body));
    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.end('{"id":"test-email"}');
  });
  provider.listen(0, '127.0.0.1');
  await once(provider, 'listening');
  t.after(() => new Promise(resolve => provider.close(resolve)));
  const server = await startServer({
    NODE_ENV: 'test', RESEND_API_KEY: 're_test_sunwise_key', RESEND_FROM: 'Sunwise <verify@example.test>',
    RESEND_TEST_ENDPOINT: `http://127.0.0.1:${provider.address().port}/emails`
  });
  t.after(() => stopServer(server));
  const registration = await api(server, '/api/register', { method: 'POST', body: {
    name: 'Recovery Installer', email: 'recovery@example.test', password: 'Original-password-12345'
  } });
  const cookie = registration.response.headers.get('set-cookie').split(';')[0];
  const unknown = await api(server, '/api/password-reset/request', { method: 'POST', body: { email: 'missing@example.test' } });
  const request = await api(server, '/api/password-reset/request', { method: 'POST', body: { email: 'recovery@example.test' } });
  assert.equal(request.response.status, 202);
  assert.deepEqual(request.data, unknown.data, 'do not disclose whether an account exists');
  const email = await Promise.race([delivered, sleep(10000).then(() => { throw new Error('No recovery email'); })]);
  const link = new URL(email.text.match(/https?:\/\/\S+/)[0]);
  assert.equal(link.pathname, '/workspace');
  assert.equal(link.search, '');
  const token = new URLSearchParams(link.hash.slice(1)).get('reset-password');
  assert.match(token, /^[A-Za-z0-9_-]{43}$/);
  assert.doesNotMatch(JSON.stringify(request.data), new RegExp(token));
  const reset = await api(server, '/api/password-reset/complete', { method: 'POST', body: { token, password: 'New-password-123456' } });
  assert.equal(reset.response.status, 200);
  const replay = await api(server, '/api/password-reset/complete', { method: 'POST', body: { token, password: 'Another-password-123456' } });
  assert.equal(replay.response.status, 400);
  assert.equal((await api(server, '/api/me', { cookie })).response.status, 401);
  const login = await api(server, '/api/login', { method: 'POST', body: { email: 'recovery@example.test', password: 'New-password-123456' } });
  assert.equal(login.response.status, 200);
});

test('all shipped JavaScript files parse before deployment', () => {
  for (const file of ['server.js', 'server/security.js', 'server/ai-response-cache.js', 'server/agent-survey.js', 'server/datasheet-lookup.js', 'server/whatsapp-cloud.js', 'postgres-store.js', 'migrate-to-postgres.js', 'rotate-postgres-key.js', 'store-crypto.js', 'shared/sizing.js', 'shared/utils.js', 'shared/today-queue.js', 'sizing-core.js', 'catalog-specs.js', 'quote-review.js', 'app.js', 'account-settings.js', 'catalog-restore.js', 'workspace-features.js', 'payment-match.js', 'workspace-today.js', 'landing.js', 'startup.js', 'dashboard-greeting.js', 'service-worker.js']) {
    assert.doesNotThrow(() => new vm.Script(fs.readFileSync(path.join(root, file), 'utf8'), { filename: file }), file);
  }
  const server = fs.readFileSync(path.join(root, 'server.js'), 'utf8');
  const security = fs.readFileSync(path.join(root, 'server/security.js'), 'utf8');
  assert.doesNotMatch(server + security, /scryptSync/, 'password derivation must not block the request event loop');
  assert.match(server, /createPasswordCredential, verifyPasswordCredential/, 'account flows use the shared security module');
  assert.match(security, /await scryptAsync\(/, 'account creation and sign-in must use asynchronous password derivation');
});

test('Today dashboard modules are shipped, publicly served, and ordered after project features', () => {
  const html = fs.readFileSync(path.join(root, 'index.html'), 'utf8');
  const server = fs.readFileSync(path.join(root, 'server.js'), 'utf8');
  const serviceWorker = fs.readFileSync(path.join(root, 'service-worker.js'), 'utf8');
  assert.match(html, /data-view="today"[\s\S]*?id="today-count"/);
  assert.match(html, /\/shared\/today-queue\.js\?v=1/);
  assert.ok(html.indexOf('workspace-features.js') < html.indexOf('workspace-today.js'), 'WhatsApp project actions extend the fully rendered project link card');
  assert.match(server, /'shared\/today-queue\.js'/);
  assert.match(server, /'workspace-today\.js'/);
  const stylesheet = html.match(/href="\/(styles\.css\?v=\d+)"/)?.[1];
  assert.ok(stylesheet, 'index.html declares a versioned stylesheet');
  assert.ok(serviceWorker.includes("'./" + stylesheet + "'"), 'the service worker caches the same stylesheet');
  const appAsset = html.match(/<script src="(\/app\.js\?v=\d+)"><\/script>/)?.[1];
  assert.ok(appAsset, 'index.html declares a versioned app.js asset');
  assert.ok(serviceWorker.includes(`'./${appAsset.slice(1)}'`), 'the service worker caches the same app.js version as index.html');
  assert.match(serviceWorker, /startup\.js\?v=2/);
  assert.match(html, /startup\.js\?v=2/);
  assert.match(serviceWorker, /const CACHE_NAME = 'sunwise-shell-v\d+'/);
  assert.match(serviceWorker, /shared\/sizing\.js\?v=5/);
  assert.match(html, /shared\/sizing\.js\?v=5/);
  assert.match(serviceWorker, /survey-engineering\.js\?v=7/);
  assert.match(html, /survey-engineering\.js\?v=7/);
  assert.ok(html.indexOf('workspace-features.js') < html.indexOf('payment-match.js') && html.indexOf('payment-match.js') < html.indexOf('workspace-today.js'), 'payment matching extends the invoice screen after base features load');
  assert.match(server, /'payment-match\.js'/);
  assert.match(server, /'payment-match\.css'/);
  assert.match(serviceWorker, /payment-match\.js\?v=2/);
  assert.match(serviceWorker, /payment-match\.css\?v=1/);
  for (const file of ['workspace-today', 'workspace-features', 'account-settings', 'quote-review']) {
    const script = [...html.matchAll(/src="\/([a-z-]+\.js\?v=\d+)"/g)]
      .map(match => match[1]).find(src => src.startsWith(file + '.js?'));
    assert.ok(script, file + ' needs a versioned script in the workspace');
    assert.ok(serviceWorker.includes("'./" + script + "'"), file + ' needs the same version in the offline shell');
  }
});

test('workspace billing card shows plan limits and only links to configured support', () => {
  const source = fs.readFileSync(path.join(root, 'app.js'), 'utf8');
  const definition = /^function workspacePlanCard\(\)\{[\s\S]*?^\}/m.exec(source)?.[0];
  assert.ok(definition, 'workspace plan card renderer is present');
  const render = state => vm.runInNewContext(`${definition}; workspacePlanCard();`, {
    activeInstaller: state,
    esc: value => String(value).replace(/[&<>"']/g, character => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[character]),
    money: value => `₦${Math.round(Number(value)).toLocaleString('en-NG')}`
  });
  const free = render({ plan: 'free', projectQuota: { active: 3, limit: 3 }, billing: { monthlyPriceKobo: 0 } });
  assert.match(free, /Free plan/);
  assert.match(free, /3 of 3 project slots used/);
  assert.doesNotMatch(free, /href="https:\/\/wa\.me\//);
  assert.match(free, /No payment has been taken/);
  const expired = render({ plan: 'free', projectQuota: { active: 2, limit: 3 }, billing: { paidThrough: '2026-12-20' } });
  assert.doesNotMatch(expired, /Paid through 2026-12-20/);
  const pro = render({ plan: 'pro', projectQuota: { active: 4, limit: null }, billing: {
    monthlyPriceKobo: 1500000, paidThrough: '2027-01-01', supportWhatsAppE164: '+2348000000000'
  } });
  assert.match(pro, /Pro plan/);
  assert.match(pro, /4 project slots in use · no plan cap/);
  assert.match(pro, /₦15,000 per month/);
  assert.match(pro, /Paid through 2027-01-01/);
  assert.match(pro, /href="https:\/\/wa\.me\/2348000000000\?/);
  assert.match(pro, /Requesting instructions does not charge your account/);
  const email = render({ plan: 'free', projectQuota: { active: 1, limit: 3 }, billing: { supportEmail: 'help@example.test' } });
  assert.match(email, /mailto:help%40example\.test/);
});

test('nested dialogs expose a back action that restores the prior dialog', () => {
  const source = fs.readFileSync(path.join(root, 'app.js'), 'utf8');
  const lines = source.split(/\r?\n/);
  const definitions = [
    lines.find(line => line.startsWith('const modalHistory=')),
    lines.find(line => line.startsWith('function showModalBase(')),
    lines.find(line => line.startsWith('function showModal(')),
    lines.find(line => line.startsWith('function backModal(')),
    lines.find(line => line.startsWith('function closeModalBase(')),
    lines.find(line => line.startsWith('function closeModal('))
  ];
  assert.ok(definitions.every(Boolean), 'dialog navigation functions should be present');
  const modalRoot = {
    html: '', modalScroll: 0, bodyScroll: 0,
    set innerHTML(value) { this.html = value; this.modalScroll = 0; this.bodyScroll = 0; },
    get innerHTML() { return this.html; },
    querySelector(selector) {
      if (selector === '.modal') {
        if (!this.html.includes('class="modal ')) return null;
        return {
          get scrollTop() { return modalRoot.modalScroll; },
          set scrollTop(value) { modalRoot.modalScroll = value; },
          querySelector(innerSelector) {
            if (innerSelector === '.modal-head h2') return { textContent: modalRoot.html.match(/<h2>(.*?)<\/h2>/)?.[1] || '' };
            if (innerSelector === '.modal-body') return {
              get scrollTop() { return modalRoot.bodyScroll; },
              set scrollTop(value) { modalRoot.bodyScroll = value; }
            };
            return null;
          }
        };
      }
      return null;
    }
  };
  const context = { document: { querySelector: selector => selector === '#modal-root' ? modalRoot : null }, esc: value => String(value) };
  context.invokeAppHandler = (name, args) => context[`${name}Base`](...args);
  vm.runInNewContext(definitions.join('\n'), context);
  context.showModal('Project details', 'Parent project', '<input value="draft">');
  modalRoot.modalScroll = 84;
  modalRoot.bodyScroll = 29;
  context.showModal('Edit quotation', 'Update project quote', '<input value="child">');
  assert.match(modalRoot.html, /data-action="back-modal" aria-label="Back to previous dialog"/);
  context.backModal();
  assert.match(modalRoot.html, /<h2>Project details<\/h2>/);
  assert.match(modalRoot.html, /value="draft"/);
  assert.doesNotMatch(modalRoot.html, /data-action="back-modal"/);
  assert.equal(modalRoot.modalScroll, 84);
  assert.equal(modalRoot.bodyScroll, 29);
  assert.match(source, /if\(a==='back-modal'\)backModal\(\)/);
  context.closeModal();
  context.showModal('New project', 'Start fresh', '<form></form>');
  assert.doesNotMatch(modalRoot.html, /data-action="back-modal"/);
});

test('sidebar quick guide is a real button wired directly to the guided tour', () => {
  const shell = fs.readFileSync(path.join(root, 'index.html'), 'utf8');
  const app = fs.readFileSync(path.join(root, 'app.js'), 'utf8');
  assert.match(shell, /<button type="button" class="text-button" data-action="start-guide">Take the quick guide/);
  assert.match(app, /link\.addEventListener\('click',event=>\{event\.preventDefault\(\);startGuidedTour\('installer'\)\}\)/);
  assert.match(app, /link\.dataset\.guideBound!=='true'/);
});

test('installer profile opens account settings and guide controls stay above the spotlight', () => {
  const shell = fs.readFileSync(path.join(root, 'index.html'), 'utf8');
  const app = fs.readFileSync(path.join(root, 'app.js'), 'utf8');
  const css = fs.readFileSync(path.join(root, 'styles.css'), 'utf8');
  assert.match(shell, /<button class="profile-button"[^>]*data-action="account-settings"[^>]*aria-label="Open account settings"/);
  assert.match(app, /sunwise-guide-layer/);
  assert.match(app, /append\(overlay,layer\)/);
  assert.match(css, /sunwise-guide-layer\{[^}]*z-index:122/);
  assert.match(css, /sunwise-tour-spotlight\{[^}]*z-index:121/);
});
test('deployment environment template lists required settings without secrets', () => {
  const template = fs.readFileSync(path.join(root, '.env.example'), 'utf8');
  const docs = fs.readFileSync(path.join(root, 'DEPLOYMENT.md'), 'utf8');
  const nodeVersion = fs.readFileSync(path.join(root, '.node-version'), 'utf8').trim();
  assert.match(nodeVersion, /^24\.\d+\.\d+$/);
  assert.match(template, new RegExp(`^NODE_VERSION=${nodeVersion.replaceAll('.', '\\.')}$`, 'm'));
  for (const name of ['NODE_ENV', 'NODE_VERSION', 'PUBLIC_ORIGIN', 'DATABASE_URL', 'DATA_ENCRYPTION_KEY', 'DATABASE_SCHEMA', 'DATABASE_SSL_MODE', 'KYC_RETENTION_DAYS', 'KYC_REVIEWER_INSTALLER_ID', 'TRUST_PROXY']) {
    assert.match(template, new RegExp(`^${name}=`, 'm'), `document ${name}`);
  }
  assert.match(template, /^DATABASE_URL=$/m);
  assert.match(template, /^DATA_ENCRYPTION_KEY=$/m);
  assert.match(template, /^KYC_RETENTION_DAYS=730$/m);
  assert.match(template, /^KYC_REVIEWER_INSTALLER_ID=$/m);
  assert.match(template, /does not load dotenv files/i);
  assert.match(docs, /\.env\.example.*reference file/i);
  assert.match(docs, /KYC_REVIEWER_INSTALLER_ID/);
});

test('quality workflow runs scheduled and manual security and integration checks', () => {
  const workflow = fs.readFileSync(path.join(root, '.github', 'workflows', 'quality.yml'), 'utf8');
  assert.match(workflow, /schedule:\s*\r?\n\s+- cron:/);
  assert.match(workflow, /workflow_dispatch:/);
  assert.match(workflow, /- run: npm audit/);
  assert.match(workflow, /node-version: \[24, 26\]/);
  assert.match(workflow, /image: postgres:18-alpine/);
  assert.match(workflow, /REQUIRE_TEST_POSTGRES:\s*'true'/, 'CI must fail if the PostgreSQL test is skipped');
});

test('production PostgreSQL configuration enforces verified TLS and safe schema names', () => {
  assert.throws(() => databaseConfig('postgresql://db.example.test/sunwise?application_name=ok%00options%3D-c%20search_path%3Dpublic', { production: true, schema: 'public' }), /must not contain NUL bytes/);
  assert.throws(() => databaseConfig('postgresql://db.example.test/sunwise\u0000', { production: true, schema: 'public' }), /must not contain NUL bytes/);
  const secure = databaseConfig('postgresql://sunwise:secret@db.example.test:5432/sunwise?sslmode=require', {
    production: true,
    schema: 'sunwise_data'
  });
  assert.equal(secure.ssl.rejectUnauthorized, true);
  const privateRenderTls = databaseConfig('postgresql://db.internal/sunwise?sslmode=require', {
    production: true,
    schema: 'public',
    tlsMode: 'require'
  });
  assert.equal(privateRenderTls.ssl.rejectUnauthorized, false, 'explicit require mode retains TLS but accommodates self-signed private endpoints');
  assert.throws(() => databaseConfig('postgresql://db.example.test/sunwise', { production: true, schema: 'public', tlsMode: 'disable' }), /DATABASE_SSL_MODE/);
  assert.throws(() => databaseConfig('postgresql://db.example.test/sunwise?sslmode=disable', { production: true, schema: 'public', tlsMode: 'require' }), /must use TLS/);
  assert.equal(secure.connectionTimeoutMillis, 5000);
  assert.equal(secure.statement_timeout, 15000);
  assert.equal(secure.lock_timeout, 10000);
  assert.equal(secure.idle_in_transaction_session_timeout, 20000);
  assert.equal(secure.query_timeout, 20000);
  assert.equal(new URL(secure.connectionString).searchParams.has('sslmode'), false, 'connection URL flags must not override certificate verification');
  assert.throws(() => databaseConfig('postgresql://db.example.test/sunwise?sslmode=disable', { production: true, schema: 'public' }), /must use TLS/);
  assert.throws(() => databaseConfig('postgresql://db.example.test/sunwise', { production: true, schema: 'x"; DROP SCHEMA public' }), /valid PostgreSQL schema/);
  assert.throws(() => databaseConfig('postgresql://db.example.test/sunwise?sslcert=%2Ftmp%2Fclient.crt', { production: true, schema: 'public' }), /Provide both sslcert and sslkey/);

  const temporaryRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'sunwise-ca-'));
  try {
    const caFile = path.join(temporaryRoot, 'provider-ca.pem');
    fs.writeFileSync(caFile, 'test CA certificate');
    const url = new URL('postgresql://db.example.test/sunwise');
    url.searchParams.set('sslrootcert', caFile);
    const withCa = databaseConfig(url.toString(), { production: true, schema: 'public' });
    assert.equal(withCa.ssl.ca, 'test CA certificate');
    assert.equal(new URL(withCa.connectionString).searchParams.has('sslrootcert'), false);
  } finally {
    fs.rmSync(temporaryRoot, { recursive: true, force: true });
  }
});

test('PostgreSQL key rotation refuses a no-op key before connecting', () => {
  const key = crypto.randomBytes(32).toString('base64');
  const result = spawnSync(process.execPath, [path.join(root, 'rotate-postgres-key.js')], {
    env: { ...process.env, NODE_ENV: 'test', DATABASE_URL: 'invalid-url', OLD_DATA_ENCRYPTION_KEY: key, DATA_ENCRYPTION_KEY: key },
    encoding: 'utf8',
    timeout: 3000
  });
  assert.notEqual(result.status, 0);
  assert.match(result.stderr, /must differ from the current key/);
});

test('trusted proxy client addresses separate signup abuse counters', async t => {
  const server = await startServer({ TRUST_PROXY: 'true' });
  t.after(() => stopServer(server));
  for (let attempt = 0; attempt < 8; attempt++) {
    const result = await api(server, '/api/register', {
      method: 'POST', body: { name: 'x' }, headers: { 'X-Forwarded-For': '198.51.100.7, 203.0.113.7' }
    });
    assert.equal(result.response.status, 400);
  }
  let result = await api(server, '/api/register', {
    method: 'POST', body: { name: 'x' }, headers: { 'X-Forwarded-For': '203.0.113.8' }
  });
  assert.equal(result.response.status, 400, 'a different client address must receive its own allowance');
  result = await api(server, '/api/register', {
    method: 'POST', body: { name: 'x' }, headers: { 'X-Forwarded-For': '198.51.100.1, 203.0.113.7' }
  });
  assert.equal(result.response.status, 429, 'use the rightmost address supplied by the trusted proxy');
});

test('customer-facing installation progress is validated and bounded', () => {
  const source = fs.readFileSync(path.join(root, 'server.js'), 'utf8');
  const declaration = source.match(/function publicInstallationProgress\(progress\) \{[\s\S]*?\n\}/)?.[0];
  assert.ok(declaration, 'find the public progress sanitizer');
  const sanitize = new Function(`${declaration}\nreturn publicInstallationProgress;`)();
  assert.deepEqual(sanitize({ stage: 'Installation scheduled', scheduledDate: '2026-12-20', note: ' Ready ', updatedAt: '2026-12-07T10:00:00.000Z' }), {
    stage: 'Installation scheduled', scheduledDate: '2026-12-20', note: 'Ready', updatedAt: '2026-12-07T10:00:00.000Z'
  });
  assert.equal(sanitize({ stage: '<script>alert(1)</script>', scheduledDate: '2026-02-31' }), null);
  const bounded = sanitize({ stage: 'Completed', scheduledDate: 'not a date', note: 'x'.repeat(900), updatedAt: 'y'.repeat(100) });
  assert.equal(bounded.scheduledDate, '');
  assert.equal(bounded.note.length, 500);
  assert.equal(bounded.updatedAt.length, 40);
});

test('installation progress waits for the workspace save before confirming success', () => {
  const app = fs.readFileSync(path.join(root, 'app.js'), 'utf8');
  const handler = app.split('\n').find(line => line.startsWith("document.addEventListener('submit',async event=>{const form=event.target;if(form?.id!=='installation-progress-form')"));
  assert.ok(handler, 'find the single capture-phase progress save handler');
  assert.match(handler, /const saved=await saveState\(\)/, 'do not announce success before persistence finishes');
  assert.match(handler, /if\(!saved\)\{project\.installationProgress=prior;project\.status=priorStatus/, 'restore the previous stage and status when persistence fails');
  assert.match(handler, /project\.status=stage==='Completed'\?'Completed':'In progress'/, 'keep the project status in sync with its saved stage');
  assert.match(app.slice(app.indexOf('function saveState('), app.indexOf('function saveState(') + 4900), /return syncQueue/, 'expose completion of queued workspace saves');
});

test('installer sessions stay bounded and the oldest session is revoked first', async t => {
  const server = await startServer();
  t.after(() => stopServer(server));
  let result = await api(server, '/api/register', {
    method: 'POST', body: { name: 'Session Test', email: 'sessions@example.test', password: 'Test-password-123' }
  });
  assert.equal(result.response.status, 201);
  const oldestCookie = result.response.headers.get('set-cookie').split(';')[0];
  let latestCookie = oldestCookie;
  for (let attempt = 0; attempt < 23; attempt++) {
    result = await api(server, '/api/login', {
      method: 'POST', body: { email: 'sessions@example.test', password: 'Test-password-123' }
    });
    assert.equal(result.response.status, 200);
    latestCookie = result.response.headers.get('set-cookie').split(';')[0];
  }
  const state = JSON.parse(fs.readFileSync(path.join(server.temporaryRoot, 'data', 'store.json'), 'utf8'));
  assert.equal(state.sessions.length, 20, 'keep only the configured number of active sessions per installer');
  assert.equal((await api(server, '/api/workspace', { cookie: oldestCookie })).response.status, 401);
  assert.equal((await api(server, '/api/workspace', { cookie: latestCookie })).response.status, 200);
});

test('login account lock and IP throttling persist across server restarts', async t => {
  const sharedRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'sunwise-login-controls-'));
  const dataDir = path.join(sharedRoot, 'data');
  const encryptionKey = crypto.randomBytes(32).toString('base64');
  const env = { DATA_DIR: dataDir, DATA_ENCRYPTION_KEY: encryptionKey, LOGIN_IP_LIMIT: '40' };
  t.after(() => fs.rmSync(sharedRoot, { recursive: true, force: true }));

  let server = await startServer(env);
  t.after(() => server && stopServer(server));
  let result = await api(server, '/api/register', {
    method: 'POST', body: { name: 'Lock Test', email: 'lock@example.test', password: 'Test-password-123' }
  });
  assert.equal(result.response.status, 201);
  for (let attempt = 0; attempt < 5; attempt++) {
    result = await api(server, '/api/login', {
      method: 'POST', body: { email: 'lock@example.test', password: 'Wrong-password-123' }
    });
    assert.equal(result.response.status, 401, 'failed credentials return the same generic response');
  }
  result = await api(server, '/api/login', {
    method: 'POST', body: { email: 'lock@example.test', password: 'Wrong-password-123' }
  });
  assert.equal(result.response.status, 429, 'five failures lock the account');
  assert.ok(Number(result.response.headers.get('retry-after')) > 0);

  await stopServer(server);
  server = await startServer(env);
  result = await api(server, '/api/login', {
    method: 'POST', body: { email: 'lock@example.test', password: 'Test-password-123' }
  });
  assert.equal(result.response.status, 429, 'account lock survives process restart');
});

test('login IP limit is configurable, hashed at rest, and persists across restart', async t => {
  const sharedRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'sunwise-login-ip-limit-'));
  const dataDir = path.join(sharedRoot, 'data');
  const env = { DATA_DIR: dataDir, LOGIN_IP_LIMIT: '2' };
  t.after(() => fs.rmSync(sharedRoot, { recursive: true, force: true }));

  let server = await startServer(env);
  t.after(() => server && stopServer(server));
  for (let attempt = 0; attempt < 2; attempt++) {
    const result = await api(server, '/api/login', {
      method: 'POST', body: { email: 'unknown@example.test', password: 'Wrong-password-123' }
    });
    assert.equal(result.response.status, 401);
  }
  let result = await api(server, '/api/login', {
    method: 'POST', body: { email: 'another@example.test', password: 'Wrong-password-123' }
  });
  assert.equal(result.response.status, 429, 'IP limit applies across different account names');
  const persisted = fs.readFileSync(path.join(dataDir, 'store.json'), 'utf8');
  assert.doesNotMatch(persisted, /127\.0\.0\.1|unknown@example\.test/, 'rate-limit identifiers are not stored in clear text');

  await stopServer(server);
  server = await startServer(env);
  result = await api(server, '/api/login', {
    method: 'POST', body: { email: 'third@example.test', password: 'Wrong-password-123' }
  });
  assert.equal(result.response.status, 429, 'IP counter survives process restart');
});

test('trusted-proxy login IP throttle is shared across two server processes', async t => {
  const sharedRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'sunwise-login-shared-ip-'));
  const env = { DATA_DIR: path.join(sharedRoot, 'data'), LOGIN_IP_LIMIT: '2', TRUST_PROXY: 'true' };
  let first, second;
  t.after(async () => {
    if (second) await stopServer(second);
    if (first) await stopServer(first);
    fs.rmSync(sharedRoot, { recursive: true, force: true });
  });

  first = await startServer(env);
  second = await startServer(env);
  const forwarded = address => ({ 'X-Forwarded-For': address });
  let result = await api(first, '/api/login', {
    method: 'POST', body: { email: 'unknown@example.test', password: 'Wrong-password-123' },
    headers: forwarded('198.51.100.17')
  });
  assert.equal(result.response.status, 401);
  result = await api(second, '/api/login', {
    method: 'POST', body: { email: 'another@example.test', password: 'Wrong-password-123' },
    headers: forwarded('198.51.100.17')
  });
  assert.equal(result.response.status, 401, 'the shared address has one allowance across both processes');
  result = await api(first, '/api/login', {
    method: 'POST', body: { email: 'third@example.test', password: 'Wrong-password-123' },
    headers: forwarded('198.51.100.17')
  });
  assert.equal(result.response.status, 429, 'the shared IP limit is enforced after requests hit different processes');
  result = await api(second, '/api/login', {
    method: 'POST', body: { email: 'fourth@example.test', password: 'Wrong-password-123' },
    headers: forwarded('198.51.100.18')
  });
  assert.equal(result.response.status, 401, 'a distinct trusted-proxy client IP has an independent allowance');
});

test('sizing formula uses each appliance standby duration and adjustable assumptions', () => {
  const { calculateDesign: calculate, DEFAULT_SIZING_PARAMS: defaults, SIZING_VERSION } = require('./sizing-core');
  const appliances = [
    { name: 'Pump', qty: 2, watts: 100, hours: 2, backupHours: 3 },
    { name: 'Fan', qty: 1, watts: 50, hours: 6, backupHours: 5 }
  ];
  const standard = calculate(appliances, 4.5);
  assert.equal(standard.sizingVersion, SIZING_VERSION, 'each result identifies the formula version');
  assert.equal(standard.raw.energy, 700);
  assert.equal(standard.raw.backupEnergy, 850, 'standby energy must use each appliance’s own backup hours');
  assert.equal(standard.raw.peak, 250);
  assert.deepEqual([standard.inverter, standard.battery, standard.pv], [0.8, 2, 0.55]);

  const adjusted = calculate(appliances, 4, {
    ...defaults, inverterPowerFactorPct: 80, inverterMarginPct: 25, batteryUsablePct: 50,
    pvPerformancePct: 50, minInverter: 0, minBattery: 0, minPv: 0,
    inverterStep: 0.25, batteryStep: 0.1, pvStep: 0.1
  });
  assert.deepEqual([adjusted.inverter, adjusted.battery, adjusted.pv], [0.5, 1.9, 0.9]);
  const motorDesign = calculate([{ qty: 1, watts: 100, hours: 2, backupHours: 2, isMotor: true, surgeMult: 5 }], 4, {
    ...defaults, minInverter: 0, minBattery: 0, minPv: 0, inverterStep: 0.1, batteryStep: 0.1, pvStep: 0.1
  });
  assert.equal(motorDesign.raw.runningW, 100);
  assert.equal(motorDesign.raw.surgeExtraW, 400, 'starting surge is added for one motor while the running load remains on');
  assert.equal(motorDesign.raw.peak, 500);
  assert.equal(motorDesign.inverter, 0.8, 'motor surge is included before power factor and inverter headroom');
  assert.equal(motorDesign.battery, 0.3, 'battery sizing includes inverter conversion loss and usable capacity');
});

test('shared sizing module rejects invalid inputs and aggregate surveys use the same formula', () => {
  const sizing = require('./sizing-core');
  assert.throws(() => sizing.calculateDesign([], 4.5), /appliance/i);
  assert.throws(() => sizing.calculateDesign([{ qty: 1, watts: -5, hours: 2 }], 4.5), /non-negative/i);
  assert.throws(() => sizing.calculateAggregateLoadDesign({ dailyEnergyKwh: 50, peakLoadKw: 1, backupHours: 8 }, 4.5), /valid/i);
  const load = { dailyEnergyKwh: 4.1, peakLoadKw: 0.5, backupHours: 8 };
  const result = sizing.calculateAggregateLoadDesign(load, 4.5);
  assert.equal(result.sizingVersion, sizing.SIZING_VERSION);
  assert.equal(result.raw.energy, 4100);
  assert.equal(result.raw.peak, 500);
  const browserContext = { globalThis: null };
  browserContext.globalThis = browserContext;
  vm.runInNewContext(fs.readFileSync(path.join(root, 'shared', 'sizing.js'), 'utf8'), browserContext);
  vm.runInNewContext(fs.readFileSync(path.join(root, 'sizing-core.js'), 'utf8'), browserContext);
  assert.deepEqual(
    JSON.parse(JSON.stringify(browserContext.SunwiseSizing.calculateDesign([{ qty: 1, watts: 100, hours: 4, backupHours: 3 }], 4.5))),
    JSON.parse(JSON.stringify(sizing.calculateDesign([{ qty: 1, watts: 100, hours: 4, backupHours: 3 }], 4.5))),
    'browser and server use the same deterministic module'
  );
});

test('sizing accounts for simultaneous use and appliance duty cycle', () => {
  const sizing = require('./sizing-core');
  const params = { ...sizing.DEFAULT_SIZING_PARAMS, minInverter: 0, minBattery: 0, minPv: 0, inverterStep: 0.1, batteryStep: 0.1, pvStep: 0.1 };
  const result = sizing.calculateDesign([{ qty: 2, watts: 100, hours: 10, backupHours: 4, useFactor: 0.5, dutyCycle: 0.5 }], 4, params);
  assert.equal(result.raw.runningW, 100);
  assert.equal(result.raw.energy, 1000);
  assert.equal(result.raw.backupEnergy, 400);
  assert.throws(() => sizing.calculateDesign([{ qty: 1, watts: 100, hours: 4, useFactor: 1.1 }], 4, params), /use factor/i);
});

test('catalog nameplate specifications validate by equipment category without trusting free text', () => {
  const specs = require('./catalog-specs');
  assert.deepEqual(specs.fieldsFor('Solar panel').map(field => field.key), ['wp', 'voc', 'vmp', 'isc', 'tcVoc', 'tcVmp']);
  const completePanel = specs.normalize('Solar panel', { wp: 550, voc: 50, vmp: 42, isc: 14, tcVoc: -0.0025, tcVmp: -0.003 });
  assert.equal(completePanel.ready, true);
  assert.equal(completePanel.specs.voc, 50);
  assert.equal(specs.normalize('Solar panel', { wp: 550, voc: 40, vmp: 45, isc: 14, tcVoc: 0, tcVmp: -0.003 }).ready, false);
  assert.ok(specs.normalize('Solar panel', { wp: 550, voc: 40, vmp: 45, isc: 14, tcVoc: 0, tcVmp: -0.003 }).invalid.includes('vmp'));
  const cable = specs.normalize('Cable', { csa: 10, ampacity: 40 });
  assert.equal(cable.ready, true);
  assert.equal(specs.normalize('Cable', { csa: 10 }).ready, false);
  assert.ok(specs.normalize('Inverter', { ratedVa: 5000, surgeVa: 4000, systemV: 48, vdcMax: 500, mpptMin: 100, mpptMax: 450, nMppt: 2, maxIscPerMppt: 18, maxPvInputW: 6000 }).invalid.includes('surgeVa'));
  assert.equal(specs.normalize('Mounting hardware', {}).ready, false, 'non-electrical categories do not become sizing-ready');
});

test('quote electrical review compares panel and inverter nameplate limits and flags missing design inputs', () => {
  const { reviewQuote, recommendPanelQuantity } = require('./quote-review');
  const catalog = [
    { id: 'inv', category: 'Inverter', name: 'Hybrid', capacity: 5, unit: 'kVA', technicalSpecs: { ratedVa: 5000, surgeVa: 10000, systemV: 48, vdcMax: 150, mpptMin: 60, mpptMax: 120, nMppt: 2, maxIscPerMppt: 20, maxPvInputW: 2000 } },
    { id: 'bat', category: 'Battery', name: 'Lithium', capacity: 5, unit: 'kWh', technicalSpecs: { chemistry: 'lifepo4', moduleV: 48, moduleAh: 100, maxDischargeA: 100 } },
    { id: 'panel', category: 'Solar panel', name: '550 W module', capacity: 550, unit: 'W', technicalSpecs: { voc: 50, vmp: 42, isc: 14, tcVoc: -0.0025, tcVmp: -0.003 } },
    { id: 'dc-cable', category: 'Cable', name: 'DC cable', technicalSpecs: { csaMm2: 6 } }
  ];
  const lines = [{ catalogId: 'inv', qty: 1 }, { catalogId: 'bat', qty: 2 }, { catalogId: 'panel', qty: 4 }, { catalogId: 'dc-cable', qty: 1 }];
  const report = reviewQuote(catalog, lines, { inverter: 5 });
  assert.equal(report.status, 'review-required');
  assert.ok(report.warnings.some(message => message.includes('2200 W') && message.includes('maximum PV input')));
  assert.ok(report.warnings.some(message => message.includes('panels per string') && message.includes('Cold-weather Voc correction')));
  assert.ok(report.warnings.some(message => message.includes('series/parallel arrangement')));
  assert.ok(report.warnings.some(message => message.includes('Cable · DC cable') && message.includes('complete nameplate data')));
  assert.ok(report.warnings.some(message => message.includes('does not calculate cable ampacity') && message.includes('voltage drop')));

  const plan = recommendPanelQuantity(catalog[2], { ...catalog[0], technicalSpecs: { ...catalog[0].technicalSpecs, maxPvInputW: 3000 } }, 1.65);
  assert.deepEqual(plan, { quantity: 4, requiredQuantity: 3, strings: 2, modulesPerString: 2, minSeries: 2, maxSeries: 2 }, 'round a 3-module requirement to two complete strings within the inverter input limit');
  assert.equal(recommendPanelQuantity(catalog[2], catalog[0], 1.65), null, 'do not upsize past the inverter maximum PV input');

  const incompatible = reviewQuote([
    { id: 'inv', category: 'Inverter', name: 'Hybrid', technicalSpecs: { ratedVa: 5000, surgeVa: 10000, systemV: 48, vdcMax: 45, mpptMin: 60, mpptMax: 120, nMppt: 2, maxIscPerMppt: 20, maxPvInputW: 5000 } },
    { id: 'panel', category: 'Solar panel', name: 'Module', capacity: 550, technicalSpecs: { voc: 50, vmp: 42, isc: 14, tcVoc: -0.0025, tcVmp: -0.003 } }
  ], [{ catalogId: 'inv', qty: 1 }, { catalogId: 'panel', qty: 2 }], { inverter: 5 });
  assert.ok(incompatible.warnings.some(message => message.includes('one panel’s recorded Voc (50 V) exceeds')));
  assert.ok(incompatible.warnings.some(message => message.includes('does not produce a series count')));

  const app = fs.readFileSync(path.join(root, 'app.js'), 'utf8');
  assert.match(app, /window\.SunwiseQuoteReview\.reviewQuote\(db\.catalog,\s*project\.items,\s*project\.design\)/, 'save an engineering-review snapshot when new quotes are created and edited');
  assert.match(app, /recommendPanelQuantity\(panel,\s*inverter,\s*design\.pv\)/, 'adjust the suggested panel count only when recorded specs and inverter limits permit it');
  assert.match(app, /planCatalogEquipment\(design,\s*db\.catalog\)/, 'use the shared catalog sizing plan when building quotation inventory lines');
  assert.match(app, /Electrical design review/);
  assert.match(app, /<details><summary>\$\{uniqueWarnings.length\}/);
  assert.match(app, /data-check-target/);
  assert.match(app, /\.modal \.detail-cards.*\.modal \.portal-hero/);
  assert.match(app, /if \(portalMode \|\| detailTab !== 'overview' \|\| !project/ , 'do not expose installer-only technical review notes to customers');
  const server = fs.readFileSync(path.join(root, 'server.js'), 'utf8');
  assert.match(server, /planCatalogEquipment\(project\.design,\s*result\.catalog\)/, 'recompute the same catalog recommendation while saving workspace designs');
});

test('structured equipment nameplate specifications persist in the installer inventory', async t => {
  const server = await startServer();
  t.after(() => stopServer(server));
  const registered = await api(server, '/api/register', {
    method: 'POST', body: { name: 'Catalog Specs Installer', email: 'catalog-specs@example.test', password: 'Catalog-specs-12345' }
  });
  assert.equal(registered.response.status, 201);
  const cookie = registered.response.headers.get('set-cookie').split(';')[0];
  let response = await api(server, '/api/workspace', { cookie });
  assert.equal(response.response.status, 200);
  const workspace = response.data.workspace;
  workspace.catalog.push({ id: 'panel-spec-1', category: 'Solar panel', brand: 'Example', name: 'Panel 550', capacity: 550, unit: 'W', technicalSpecs: { vocV: 50, vmpV: 42, iscA: 14, tcVocPctPerC: -0.0025, tcVmpPctPerC: -0.003 } });
  response = await api(server, '/api/workspace', { method: 'PUT', cookie, body: { baseVersion: response.data.version, workspace } });
  assert.equal(response.response.status, 200);
  response = await api(server, '/api/workspace', { cookie });
  assert.deepEqual(response.data.workspace.catalog[0].technicalSpecs, workspace.catalog[0].technicalSpecs);
});

test('workspace API serves the shared design engine and replaces client-supplied sizing output', async t => {
  const server = await startServer();
  t.after(() => stopServer(server));
  const registered = await api(server, '/api/register', {
    method: 'POST', body: { name: 'Sizing Authority', email: 'sizing-authority@example.test', password: 'Sizing-authority-12345' }
  });
  assert.equal(registered.response.status, 201);
  const cookie = registered.response.headers.get('set-cookie').split(';')[0];
  const sharedScript = await fetch(`${server.base}/shared/sizing.js`);
  assert.equal(sharedScript.status, 200);
  assert.match(await sharedScript.text(), /SunwiseEngineeringSizing/);
  const solarResource = await fetch(`${server.base}/peak-sun-hours.json`).then(response => response.json());
  assert.equal(solarResource.states.LAGOS.source, 'NASA POWER');
  assert.notEqual(solarResource.states.LAGOS.design, solarResource.states.KANO.design);

  let response = await api(server, '/api/workspace', { cookie });
  const project = {
    id: 'server-recalculated-project', name: 'Server sizing check', psh: 4.5,
    appliances: [{ name: 'Light', qty: 1, watts: 100, hours: 4, backupHours: 2 }],
    design: { energy: 999, inverter: 999, battery: 999, pv: 999 }
  };
  const workspace = { ...response.data.workspace, catalog: [
    { id: 'server-inverter', category: 'Inverter', name: '2 kVA inverter', capacity: 2, stock: 'In stock', technicalSpecs: { ratedVa: 2000, surgeVa: 4000, systemV: 48, vdcMax: 150, mpptMin: 60, mpptMax: 120, nMppt: 1, maxIscPerMppt: 20, maxPvInputW: 3000 } },
    { id: 'server-battery', category: 'Battery', name: '5 kWh battery', capacity: 5, stock: 'In stock', cost: 100, technicalSpecs: { chemistry: 'lifepo4', moduleV: 48, moduleAh: 100, maxDischargeA: 100 } },
    { id: 'server-panel', category: 'Solar panel', name: '550 W panel', capacity: 550, stock: 'In stock', technicalSpecs: { wp: 550, voc: 50, vmp: 42, isc: 14, tcVoc: -0.0025, tcVmp: -0.003 } }
  ], projects: [project] };
  response = await api(server, '/api/workspace', { method: 'PUT', cookie, body: { baseVersion: response.data.version, workspace } });
  assert.equal(response.response.status, 200);
  response = await api(server, '/api/workspace', { cookie });
  const saved = response.data.workspace.projects[0].design;
  assert.equal(saved.raw.energy, 400);
  assert.notEqual(saved.inverter, 999);
  assert.equal(saved.sizingVersion, '4.0.0');
  const savedProject = response.data.workspace.projects[0];
  assert.equal(savedProject.catalogSizingPlan.version, 'catalog-plan-1');
  assert.equal(savedProject.catalogSizingPlan.selected.Inverter.catalogId, 'server-inverter');
  assert.equal(savedProject.catalogSizingPlan.selected.Battery.catalogId, 'server-battery');
  assert.equal(savedProject.catalogSizingPlan.selected['Solar panel'].catalogId, 'server-panel');

  const profiledProject = {
    id: 'profiled-project', name: 'Backup profile check', state: 'Lagos', psh: solarResource.states.LAGOS.design,
    pshSource: 'client supplied value', pshVerified: true, surveyMode: 'aggregate',
    aggregateLoad: { dailyEnergyKwh: 24, peakLoadKw: 2, backupHours: 6 },
    backupWindow: { start: 18, end: 24 }, loadProfile: { night: 0.1, day: 0.3, evening: 0.6 },
    design: { backupEnergy: 999, assumptionsSnapshot: { untrusted: true } }
  };
  response = await api(server, '/api/workspace', { cookie });
  const profiledWorkspace = { ...response.data.workspace, projects: [profiledProject] };
  response = await api(server, '/api/workspace', { method: 'PUT', cookie, body: { baseVersion: response.data.version, workspace: profiledWorkspace } });
  assert.equal(response.response.status, 200);
  response = await api(server, '/api/workspace', { cookie });
  const profileSaved = response.data.workspace.projects[0];
  assert.equal(profileSaved.design.backupEnergy, 14.4);
  assert.equal(profileSaved.design.assumptions.batteryShare, 0.7);
  assert.equal(profileSaved.design.assumptionsSnapshot.pshSource.startsWith('NASA POWER'), true);
  assert.equal(profileSaved.design.assumptionsSnapshot.untrusted, undefined);
});

test('equipment catalog keeps installation add-ons inside the main equipment flow', () => {
  const source = fs.readFileSync(path.join(root, 'app.js'), 'utf8');
  assert.equal((source.match(/function catalogView\(/g) || []).length, 1, 'avoid stale duplicate catalog renderers');
  assert.doesNotMatch(source, /catalog-quick-add/, 'BoS, logistics, and workmanship are added through the catalog form');
  assert.match(source, /custom-category-form/, 'installers can add a category without creating a catalog item');
  assert.match(source, /customCategories:normalizeCustomCategories\(source\.customCategories\)/, 'custom categories are persisted with workspace data');
  assert.match(source, /\[\.\.\.equipmentCategories,\.\.\.normalizeCustomCategories\(db\.customCategories\)\]/, 'built-in categories appear for every account and custom categories are added per account');
  assert.match(source, /id="open-equipment-form"/);
  assert.match(source, /catalog-import-inline/, 'catalog file upload is discoverable inside Add inventory');
  assert.match(source, /data-action="open-catalog-import">↑ Import files/, 'Add inventory opens the safe multi-file import preview flow');
  const restoreSource = fs.readFileSync(path.join(root, 'catalog-restore.js'), 'utf8');
  assert.doesNotMatch(restoreSource, /showModal|data-action="open-catalog-restore"|Restore catalog/, 'catalog restore controls and dialog are removed from the UI');
});

test('custom equipment categories normalize names and exclude built-in duplicates', () => {
  const source = fs.readFileSync(path.join(root, 'app.js'), 'utf8');
  const declaration = source.split('\n').find(line => line.startsWith('function normalizeCustomCategories('));
  assert.ok(declaration, 'custom category normalization exists');
  const normalize = new Function(`${declaration}\nreturn normalizeCustomCategories;`)();
  assert.deepEqual(normalize([' Monitoring ', 'monitoring', 'Cable', '<bad>', 'x'.repeat(51), 'Safety  devices']), ['Monitoring', 'Safety devices']);
});

test('catalog backup restore validates entries and merges without replacing live items', () => {
  const source = fs.readFileSync(path.join(root, 'catalog-restore.js'), 'utf8');
  const start = source.indexOf('function normalizeCatalogRestoreItems');
  const end = source.indexOf('globalThis.SunwiseCatalogRestoreUtils', start);
  assert.ok(start >= 0 && end > start, 'catalog restore helpers must exist');
  let generatedId = 0;
  const helpers = new Function('crypto', `${source.slice(start, end)}\nreturn { normalizeCatalogRestoreItems, mergeCatalogRestoreItems };`)({ randomUUID: () => `restored-${++generatedId}` });
  const sourceItem = {
    id: 'cable-6mm', category: 'Cable', brand: '', name: 'DC cable', spec: 'Copper', dimension: '6 mm',
    capacity: 6, unit: 'mm²', cost: 120000, price: 150000, warrantyYears: 0, stock: 'In stock', privateNote: 'discard me'
  };
  const [clean] = helpers.normalizeCatalogRestoreItems([sourceItem]);
  assert.equal(clean.id, 'cable-6mm');
  assert.equal(clean.dimension, '6 mm');
  assert.equal(clean.warrantyYears, 0);
  assert.equal(Object.hasOwn(clean, 'privateNote'), false, 'unknown backup fields must not be copied');
  assert.throws(() => helpers.normalizeCatalogRestoreItems([{ ...sourceItem, price: -1 }]), /invalid selling price/);
  const existing = [{ id: 'existing', name: 'Keep this item' }];
  const merged = helpers.mergeCatalogRestoreItems(existing, [clean]);
  assert.equal(merged.imported, 1);
  assert.deepEqual(existing, [{ id: 'existing', name: 'Keep this item' }], 'do not mutate the current catalog');
  const repeated = helpers.mergeCatalogRestoreItems(merged.catalog, [clean]);
  assert.equal(repeated.imported, 0);
  assert.equal(repeated.skipped, 1, 'restoring the same backup twice should not duplicate matching IDs');
  assert.deepEqual(merged.catalog.map(item => item.id), ['existing', 'cable-6mm']);
  const collision = helpers.mergeCatalogRestoreItems([{ ...clean, name: 'Different live product' }], [clean]);
  assert.equal(collision.imported, 1);
  assert.equal(collision.catalog[1].id, 'restored-1', 'conflicting IDs receive a fresh ID');
});

test('every rendered data-action control has a delegated action route', () => {
  const source = fs.readFileSync(path.join(root, 'app.js'), 'utf8');
  const featureSource = fs.readFileSync(path.join(root, 'workspace-features.js'), 'utf8');
  const actionSources = `${source}\n${featureSource}`;
  const rendered = new Set([...source.matchAll(/data-action\\?=["']([a-z0-9-]+)\\?["']/g)].map(match => match[1]));
  const comparisons = new Set([...actionSources.matchAll(/(?:===|==)\s*["']([a-z0-9-]+)["']/g)].map(match => match[1]));
  const closestSelectors = actionSources.split(/\.closest\(/).map(section => section.slice(0, 320));
  for (const action of rendered) {
    assert.ok(comparisons.has(action) || closestSelectors.some(selector => selector.includes(action)), `No delegated click route for data-action="${action}"`);
  }
  const routeButton = (tag, sourceText) => {
    if (/(?:data-action|data-customer-action|data-view)=/.test(tag) || /type=["']submit["']|form=["']/.test(tag)) return true;
    if (tag.includes('sunwise-guide-') && sourceText.includes("addEventListener('click'")) return true;
    if (tag.includes('customer-tour-launch') && sourceText.includes("closest('.customer-tour-launch')")) return true;
    const id = tag.match(/\bid=["']([^"']+)["']/)?.[1];
    return !!id && (sourceText.includes(`#${id}`) || sourceText.includes(`'${id}'`) || sourceText.includes(`"${id}"`));
  };
  const appButtons = [...source.matchAll(/<button\b[^>]*>/g)].map(match => match[0]);
  for (const button of appButtons) assert.ok(routeButton(button, source), `Button has no click or submit route: ${button}`);
  const shell = fs.readFileSync(path.join(root, 'index.html'), 'utf8');
  for (const button of [...shell.matchAll(/<button\b[^>]*>/g)].map(match => match[0])) {
    assert.ok(routeButton(button, source), `Shell button has no click or submit route: ${button}`);
  }
});

test('inventory imports and Sunwise help stay reachable from pages and dialogs', () => {
  const app = fs.readFileSync(path.join(root, 'app.js'), 'utf8');
  const features = fs.readFileSync(path.join(root, 'workspace-features.js'), 'utf8');
  const styles = fs.readFileSync(path.join(root, 'styles.css'), 'utf8');
  assert.match(app, /Import files/);
  assert.match(app, /sunwise:open-catalog-import/);
  assert.match(features, /document\.addEventListener\('sunwise:open-catalog-import', openCatalogImportModal\)/);
  assert.match(features, /id="sunwise-copilot-overlay"/);
  assert.match(features, /closeCopilotPanel\(\); closeModal\(\)/);
  assert.match(styles, /sunwise-copilot-launcher\{z-index:45\}/);
  assert.match(styles, /sunwise-copilot-overlay\{z-index:60\}/);
  assert.match(features, /\/api\/copilot\/status/);
  assert.match(features, /data-action="accept-copilot-consent"/);
  assert.match(features, /data-action="revoke-copilot-consent"/);
  assert.match(features, /id="copilot-survey-form"/);
  assert.match(features, /data-action="review-copilot-survey-draft"/);
  assert.match(features, /Customer name, phone, address, and missing appliance values are left for you to complete/);
  const server = fs.readFileSync(path.join(root, 'server.js'), 'utf8');
  assert.match(server, /POST.*\/api\/copilot\/survey-drafts/);
  assert.match(server, /normalizeSurveyNoteDraft/);
  assert.match(features, /account_settings/);
  assert.match(features, /edit_quote/);
  assert.match(features, /prepare_profile_change/);
  assert.match(features, /data-action="use-copilot-profile-proposal"/);
  assert.match(features, /Nothing is changed until you choose Apply suggested change/);
  const accountSettings = fs.readFileSync(path.join(root, 'account-settings.js'), 'utf8');
  assert.match(accountSettings, /openAccountSettings\(profileDraft = null\)/);
  assert.match(accountSettings, /data-action="edit-verified-contact"/);
  assert.match(accountSettings, /Confirm email/);
  assert.match(accountSettings, /Confirm phone/);
});

test('invoice revision delete controls stay at the leading edge of scrollable rows', () => {
  const app = fs.readFileSync(path.join(root, 'app.js'), 'utf8');
  const styles = fs.readFileSync(path.join(root, 'styles.css'), 'utf8');
  assert.match(app, /invoice-edit-line"><button type="button" class="delete-row" data-action="remove-invoice-line"/);
  assert.match(app, /invoice-edit-labels"><span><\/span><span>Catalog component/);
  assert.match(app, /b\.dataset\.action==='remove-invoice-line'\).*updateInvoiceRevisionTotal\(\)/);
  assert.match(styles, /invoice-edit-line \.delete-row\{grid-column:1;grid-row:1/);
});

test('all landing-page section links resolve to a page anchor', () => {
  const landing = fs.readFileSync(path.join(root, 'landing.html'), 'utf8');
  const ids = new Set([...landing.matchAll(/\bid="([^"]+)"/g)].map(match => match[1]));
  const fragments = new Set([...landing.matchAll(/href="#([^"]+)"/g)].map(match => match[1]));
  for (const fragment of fragments) assert.ok(ids.has(fragment), `Landing page link #${fragment} has no target`);
});

test('installer quote previews point to the implemented secure customer-link flow', () => {
  const app = fs.readFileSync(path.join(root, 'app.js'), 'utf8');
  assert.match(app, /Installer preview only\. Create a private link from Project overview to let your customer review and respond securely\./);
  assert.doesNotMatch(app, /A real share link needs a secure backend/);
  assert.match(app, /data-action="create-customer-link"/);
});

test('customer transfer notices use one form submission path', () => {
  const app = fs.readFileSync(path.join(root, 'app.js'), 'utf8');
  assert.match(app, /form\.matches\('\.customer-response-box\[data-invoice-id\]'\)[\s\S]{0,300}customerPortalAction\('payment-notices'/);
  assert.doesNotMatch(app, /data-customer-action="payment-notice"/);
});

test('installer payment confirmation button records without a native page reload', () => {
  const app = fs.readFileSync(path.join(root, 'app.js'), 'utf8');
  assert.match(app, /type="submit" form="payment-form">Confirm payment/);
  assert.match(app, /fetch\('\/api\/invoices\/' \+ encodeURIComponent\(id\) \+ '\/payments\/confirm'/);
  assert.match(app, /form\.matches\('#payment-form'\)\) \{ event\.preventDefault\(\); recordPayment\(form\); \}/);
  const transfer = fs.readFileSync(path.join(root, 'server/workspace-transfer.js'), 'utf8');
  assert.match(transfer, /method: 'manual_transfer'[\s\S]*?createdAt: now\.toISOString\(\)/);
});

test('empty quotations cannot be accepted by customers or installers', () => {
  const app = fs.readFileSync(path.join(root, 'app.js'), 'utf8');
  const server = fs.readFileSync(path.join(root, 'server.js'), 'utf8');
  assert.match(app, /function quoteCanBeAccepted\(p\)/);
  assert.match(app, /quoteCanBeAccepted\(p\)&&\['Quote ready','Awaiting acceptance'\]/);
  assert.match(app, /Your installer is preparing the quotation/);
  assert.match(app, /Add a priced component before accepting this quotation/);
  assert.match(server, /if\(!items\.some\(item=>Number\(item\?\.qty\)>0&&Number\(item\?\.price\)>0\)\|\|total<=0\)return\{emptyQuote:true\}/);
  assert.match(server, /if\(result\.emptyQuote\)return json\(res,409/);
});

test('interface motion is brief and respects reduced-motion preferences', () => {
  const styles = fs.readFileSync(path.join(root, 'styles.css'), 'utf8');
  const landing = fs.readFileSync(path.join(root, 'landing.html'), 'utf8');
  const landingScript = fs.readFileSync(path.join(root, 'landing.js'), 'utf8');
  const worker = fs.readFileSync(path.join(root, 'service-worker.js'), 'utf8');
  assert.match(styles, /@media\s*\(prefers-reduced-motion:\s*no-preference\)/);
  assert.match(styles, /@media\s*\(prefers-reduced-motion:\s*reduce\)/);
  assert.match(styles, /modal-enter[^\n]{0,80}220ms/);
  assert.match(landing, /@media\s*\(prefers-reduced-motion:\s*reduce\)/);
  assert.match(landingScript, /prefers-reduced-motion:\s*reduce/);
  assert.match(styles, /sunwise-page-enter/);
  assert.match(styles, /sunwise-live-pulse/);
  assert.match(styles, /#auth-root \.auth-card/);
  assert.match(styles, /\.quick-action:hover \.quick-arrow/);
  assert.match(styles, /body\.customer-portal-seen \.customer-progress-card \.installation-step\.done/);
  assert.match(landing, /sunwise-float/);
  assert.match(landing, /sunwise-icon-pop/);
  assert.match(landing, /\.hero > div:first-child > \*/);
  assert.match(styles, /sunwise-arrive/);
  assert.match(styles, /sunwise-sheen/);
  assert.match(styles, /sunwise-progress/);
  assert.match(worker, /sunwise-shell-v\d+/);
});

test('quote printing uses a standalone flowing document without the scrollable modal', () => {
  const app = fs.readFileSync(path.join(root, 'app.js'), 'utf8');
  const css = fs.readFileSync(path.join(root, 'styles.css'), 'utf8');
  const printQuote = app.slice(app.indexOf('function quotePrintMarkup('), app.indexOf("document.addEventListener", app.indexOf('function printQuote(id)')));
  assert.match(printQuote, /quote-print-document/);
  assert.match(printQuote, /documentContactMarkup/);
  assert.match(printQuote, /quotation-brand.*sunwiseDocumentLogo/);
  assert.match(printQuote, /documentSunwiseFooter/);
  assert.match(printQuote, /Unit price/);
  assert.doesNotMatch(printQuote, /cloneNode|sizing-basis|calculation-details|budget-tools/);
  assert.match(printQuote, /afterprint/);
  assert.match(css, /body\.printing-quote>:not\(\.quote-print-document\)\{display:none!important\}/);
  assert.match(css, /body\.printing-quote>\.quote-print-document\{display:block!important/);
  assert.match(css, /\.quotation-items thead \{ display:table-header-group/);
  assert.match(css, /\.quotation-items tr \{ break-inside:avoid/);
});

test('installer invoice print keeps branding and portal downloads PDF attachments', () => {
  const app = fs.readFileSync(path.join(root, 'app.js'), 'utf8');
  const server = fs.readFileSync(path.join(root, 'server.js'), 'utf8');
  const css = fs.readFileSync(path.join(root, 'styles.css'), 'utf8');
  const printFunctions = app.match(/function printInvoice\(id\)\s*\{/g) || [];
  assert.equal(printFunctions.length, 1, 'use one canonical installer invoice print flow');
  const invoiceMarkup = app.slice(app.indexOf('function invoiceDocumentMarkup('), app.indexOf('function printBrandedInvoice('));
  assert.match(invoiceMarkup, /installerDocumentContact\(\)/);
  assert.match(invoiceMarkup, /sunwiseDocumentLogo\(\)/);
  assert.match(invoiceMarkup, /quotation-summary/);
  assert.match(invoiceMarkup, /invoice-payment-breakdown/);
  assert.match(invoiceMarkup, /invoiceBankMarkup\(contact.paymentDetails\)/);
  assert.doesNotMatch(invoiceMarkup, /sunwise\.|INSTALLER WORKSPACE/);
  assert.match(app, /link\.href = customerPdfUrl\(\)/);
  assert.match(app, /download href=.*customerPdfUrl\(i\.id\)/);
  assert.doesNotMatch(app, /classList\.add\('printing-customer-invoice'\)/);
  assert.match(server, /businessName:String\(profile\.businessName\|\|installer\.name/);
  assert.match(css, /body\.printing-customer-invoice>\.customer-print-document\{position:static!important/);
  assert.match(css, /\.customer-print-document tr\{break-inside:avoid!important/);
  assert.match(css, /\.detail-tabs\{display:none!important\}/);
});

test('invoice identifiers use secure randomness and avoid existing invoice IDs', () => {
  const source = fs.readFileSync(path.join(root, 'app.js'), 'utf8');
  const start = source.indexOf('function newInvoiceId()');
  const end = source.indexOf('function projectTotal', start);
  assert.ok(start >= 0 && end > start, 'invoice ID generator must exist');
  assert.doesNotMatch(source, /String\(Date\.now\(\)\)\.slice\(-6\)/);
  const declaration = source.slice(start, end);
  const repeated = '11111111-1111-4000-8000-0123456789ab';
  const suffixes = [repeated, repeated, '22222222-2222-4000-8000-0123456789ac'];
  const workspace = { invoices: [] };
  const random = { randomUUID: () => suffixes.shift() };
  const nextInvoiceId = new Function('db', 'crypto', `${declaration}\nreturn newInvoiceId;`)(workspace, random);
  const first = nextInvoiceId();
  workspace.invoices.push({ id: first });
  const second = nextInvoiceId();
  assert.match(first, /^INV-\d{4}-[A-F0-9]{12}$/);
  assert.notEqual(second, first);
  assert.ok(suffixes.length === 0, 'a colliding random ID should be retried');
});

test('accepted quotes stay actionable until the installer issues an invoice', () => {
  const source = fs.readFileSync(path.join(root, 'app.js'), 'utf8');
  assert.match(source, /Accepted quotes ready to invoice/);
  assert.match(source, /data-action="create-invoice-from-accepted"/);
  assert.match(source, /Invoices appear here after the installer issues one for an accepted quote\./);
  assert.doesNotMatch(source, /Invoices will appear here when a customer accepts a quote\./);
});

test('remaining-balance invoice action preserves the full-balance flag through wrappers', () => {
  const source = fs.readFileSync(path.join(root, 'app.js'), 'utf8');
  assert.match(source, /if\(a==='stage-balance-invoice'\)stagedInvoiceModal\(act\.dataset\.id,true\)/);
  assert.match(source, /registerAppHandlerExtension\("stagedInvoiceModal", next => function\(projectId='',invoiceRemaining=false\)/);
  assert.match(source, /return next\(projectId,invoiceRemaining\)/);
  assert.match(source, /value="\$\{invoiceRemaining\?chosen\.remaining:/);
});

test('WhatsApp invoice proposals remain review-only until existing invoice forms are submitted', () => {
  const server = fs.readFileSync(path.join(root, 'server.js'), 'utf8');
  const proposal = fs.readFileSync(path.join(root, 'server/whatsapp-invoice-proposal.js'), 'utf8');
  const features = fs.readFileSync(path.join(root, 'workspace-features.js'), 'utf8');
  assert.match(server, /'prepare_quote_change', 'prepare_invoice'/);
  assert.match(server, /proposal\.kind === 'invoice_draft'/);
  assert.match(proposal, /proposalLifetimeMs = 15 \* 60 \* 1000/);
  assert.match(proposal, /proposal\.baseFingerprint !== projectInvoiceFingerprint/);
  assert.match(features, /result\.kind === 'invoice_draft'\) reviewWhatsAppInvoiceProposal/);
  assert.match(features, /data-action="continue-whatsapp-invoice-proposal"/);
  assert.match(features, /form\.elements\.amount\.value = String\(proposal\.amount\)/);
  assert.match(features, /Opening the form does not create an invoice; you must submit it yourself\./);
});

test('workspace startup keeps a visible loading and retry state', () => {
  const shell = fs.readFileSync(path.join(root, 'index.html'), 'utf8');
  const startup = fs.readFileSync(path.join(root, 'startup.js'), 'utf8');
  const worker = fs.readFileSync(path.join(root, 'service-worker.js'), 'utf8');
  assert.match(shell, /class="auth-card startup-loading"/);
  assert.match(shell, /src="\/startup\.js\?v=\d+"><\/script>/);
  assert.match(startup, /addEventListener\('error'/);
  assert.match(startup, /addEventListener\('unhandledrejection'/);
  assert.match(startup, /setTimeout\(showStartupError,\s*10000\)/);
  assert.match(startup, /Reload workspace/);
  assert.match(worker, /APP_FILES[^\n]*startup\.js/);
});

test('workspace startup keeps verification available and shows a retry after a failed render', () => {
  const startup = fs.readFileSync(path.join(root, 'startup.js'), 'utf8');
  let html = '';
  let authPending = false;
  const handlers = {};
  const rootElement = {
    querySelector(selector) {
      if (selector === '.startup-error') return html.includes('startup-error') ? {} : null;
      if (selector === '#auth-form, #workspace-identity-gate') return /id="(?:auth-form|workspace-identity-gate)"/.test(html) ? {} : null;
      if (selector === '.customer-page h1') return html.includes('class="customer-page"') && /<h1>/.test(html) ? {} : null;
      return null;
    },
    set innerHTML(value) { html = value; },
    get innerHTML() { return html; }
  };
  const appContent = { firstElementChild: null };
  const context = {
    document: {
      getElementById: id => id === 'auth-root' ? rootElement : id === 'app-content' ? appContent : null,
      body: { classList: { add: () => { authPending = true; }, contains: () => authPending } }
    },
    window: {
      addEventListener: (name, handler) => { handlers[name] = handler; },
      setTimeout: (handler, delay) => { assert.equal(delay, 10000); handlers.timeout = handler; }
    }
  };
  vm.runInNewContext(startup, context);
  html = '<main id="workspace-identity-gate"><h1>Verify your installer identity</h1></main>';
  handlers.timeout();
  assert.match(html, /Verify your installer identity/);
  assert.doesNotMatch(html, /Workspace did not open/);
  html = '';
  handlers.error();
  assert.match(html, /Workspace did not open/);
  assert.match(html, /href="\/workspace"/);
  assert.equal(authPending, true);
});

test('customer tracker entry animation does not restart on polling refreshes', () => {
  const app = fs.readFileSync(path.join(root, 'app.js'), 'utf8');
  assert.match(app, /customerPortalRenderedOnce=!!document\.querySelector\('\.customer-hero'\)/);
  assert.match(app, /customer-portal-seen/);
  assert.match(app, /setTimeout\(\(\)=>document\.body\.classList\.add\('customer-portal-seen'\),900\)/);
});

test('mobile project details keep the copilot available above dialogs and render projects as cards', () => {
  const css = fs.readFileSync(path.join(root, 'styles.css'), 'utf8');
  assert.match(css, /\.sunwise-copilot-launcher\{z-index:45\}/);
  assert.doesNotMatch(css, /body:has\(#modal-root \.modal-backdrop\) \.sunwise-copilot-launcher\{display:none!important\}/);
  assert.match(css, /\.modal-foot>\.inline-actions\{display:contents\}/);
  assert.match(css, /\.projects-table tbody tr:not\(:has\(\.empty-state\)\)\{position:relative;display:grid/);
  assert.match(css, /\.projects-table tbody td::before\{content:attr\(data-label\)/);
});

test('icon-only navigation and appliance controls have accessible names', () => {
  const shell = fs.readFileSync(path.join(root, 'index.html'), 'utf8');
  const app = fs.readFileSync(path.join(root, 'app.js'), 'utf8');
  assert.match(shell, /id="menu-toggle"[^>]*aria-label="Open menu"[^>]*aria-controls="sidebar"[^>]*aria-expanded="false"/);
  assert.match(app, /setAttribute\('aria-expanded',String\(open\)\)/);
  assert.match(app, /aria-label="Start a new site survey"/);
  assert.match(app, /aria-label="Open inventory"/);
  assert.match(app, /aria-label="\$\{label\} quantity"/);
  assert.match(app, /aria-label="\$\{label\} watts each"/);
  assert.match(app, /aria-label="\$\{label\} daily use hours"/);
  assert.match(app, /aria-label="\$\{label\} standby hours"/);
  assert.match(app, /aria-label="Remove \$\{label\}"/);
});

test('service worker never caches customer portal bearer URLs', async () => {
  const source = fs.readFileSync(path.join(root, 'service-worker.js'), 'utf8');
  const listeners = new Map();
  const cacheCalls = [];
  const request = { url: 'https://sunwise.example/customer/private-bearer-token', method: 'GET', mode: 'navigate' };
  const response = { status: 200 };
  let fetchedRequest;
  vm.runInNewContext(source, {
    URL,
    importScripts: (...scripts) => assert.deepEqual(scripts, ['./survey-outbox-core.js?v=1']),
    self: {
      location: { origin: 'https://sunwise.example' },
      addEventListener: (name, handler) => listeners.set(name, handler),
      clients: { claim: () => Promise.resolve() },
      skipWaiting: () => Promise.resolve()
    },
    caches: {
      match: (...args) => { cacheCalls.push(['match', ...args]); return Promise.resolve(null); },
      open: (...args) => { cacheCalls.push(['open', ...args]); return Promise.resolve({ put: () => Promise.resolve() }); },
      keys: () => Promise.resolve([]),
      delete: () => Promise.resolve(true)
    },
    fetch: async value => { fetchedRequest = value; return response; }
  }, { filename: 'service-worker.js' });
  const fetchHandler = listeners.get('fetch');
  assert.ok(fetchHandler, 'register a fetch listener');
  let pendingResponse;
  fetchHandler({ request, respondWith: value => { pendingResponse = value; } });
  assert.strictEqual(await pendingResponse, response);
  assert.strictEqual(fetchedRequest, request);
  assert.deepEqual(cacheCalls, [], 'customer navigation must bypass Cache Storage');
});

test('dashboard greeting uses the installer name and local time', () => {
  const morning = dashboardGreeting('  Victor Alamu  ', new Date(2026, 11, 7, 9));
  assert.equal(morning.greeting, 'Good morning, Victor ☀️');
  assert.equal(morning.date, 'Monday, 7 December 2026');
  assert.equal(dashboardGreeting('Amina Yusuf', new Date(2026, 11, 7, 14)).greeting, 'Good afternoon, Amina ☀️');
  assert.equal(dashboardGreeting('', new Date(2026, 11, 7, 19)).greeting, 'Good evening ☀️');
  const appSource = fs.readFileSync(path.join(root, 'app.js'), 'utf8');
  const shell = fs.readFileSync(path.join(root, 'index.html'), 'utf8');
  assert.match(appSource, /window\.sunwiseDashboardGreeting\(activeInstaller\?\.name\)/);
  assert.doesNotMatch(appSource, /Good morning, Tunde/);
  assert.equal((appSource.match(/localStorage\.setItem\(STORE_KEY/g) || []).length, 1, 'only device-only mode stores workspace data locally');
  assert.match(appSource, /window\.addEventListener\('beforeunload'/, 'warn before leaving with unsynced account edits');
  assert.match(appSource, /profile-copy strong'\)\.textContent='This device'/, 'device-only mode must not display a sample installer identity');
  assert.match(shell, /dashboard-greeting\.js"><\/script>\s*<script src="\/shared\/sizing\.js[^"]*"><\/script>\s*<script src="\/sizing-core\.js[^"]*"><\/script>\s*<script src="\/catalog-specs\.js[^"]*"><\/script>\s*<script src="\/shared\/catalog-validation\.js[^"]*"><\/script>\s*<script src="\/quote-review\.js[^"]*"><\/script>\s*<script src="\/app\.js/);
  assert.match(shell, /<a class="brand" href="\/workspace"/);
  assert.match(shell, /<button type="button" class="text-button" data-action="start-guide">Take the quick guide/);
  assert.doesNotMatch(shell, /data-action="learn"|Tunde Adeyemi|class="icon-button notification"/);
  assert.match(fs.readFileSync(path.join(root, 'landing.html'), 'utf8'), /id="workflow"/);
});

test('device workspace restoration tolerates incomplete cached data', () => {
  const source = fs.readFileSync(path.join(root, 'app.js'), 'utf8');
  const normalizeDeclaration = source.split('\n').find(line => line.startsWith('function normalizeWorkspaceState('));
  const customCategoryDeclaration = source.split('\n').find(line => line.startsWith('function normalizeCustomCategories('));
  const declaration = source.split('\n').find(line => line.startsWith('function loadState('));
  assert.ok(normalizeDeclaration && customCategoryDeclaration && declaration, 'find workspace and category normalizers and local loader');
  const normalizeCustomCategories = new Function(`${customCategoryDeclaration}\nreturn normalizeCustomCategories;`)();
  const normalize = new Function('normalizeCustomCategories', `${normalizeDeclaration}\nreturn normalizeWorkspaceState;`)(normalizeCustomCategories);
  const restore = new Function('localStorage', 'STORE_KEY', 'starterState', 'normalizeWorkspaceState', 'normalizeCustomCategories', `${declaration}\nreturn loadState;`);
  const state = value => restore({ getItem: () => JSON.stringify(value) }, 'test-store', {
    projects: [], catalog: [{ id: 'starter-item' }], invoices: [{ id: 'starter-invoice' }]
  }, normalize, normalizeCustomCategories)();
  const incomplete = state({ projects: [{ id: 'old-project', name: 'Older project', design: { energy: 1 } }] });
  assert.deepEqual(incomplete.catalog, []);
  assert.deepEqual(incomplete.invoices, []);
  assert.deepEqual(incomplete.projects[0].items, []);
  assert.deepEqual(incomplete.projects[0].appliances, []);
  assert.deepEqual(incomplete.projects[0].design, { energy: 1 });

  const invalidStorage = restore({ getItem: () => '{broken json' }, 'test-store', {
    projects: [], catalog: [], invoices: []
  }, normalize, normalizeCustomCategories)();
  assert.deepEqual(invalidStorage, { projects: [], catalog: [], invoices: [], customCategories: [] });

  const serverWorkspace = normalize({ projects: [null, { id: 'legacy-project', design: null }], catalog: 'invalid', invoices: null });
  assert.equal(serverWorkspace.projects.length, 1);
  assert.deepEqual(serverWorkspace.projects[0].design, {});
  assert.deepEqual(serverWorkspace.projects[0].items, []);
  assert.deepEqual(serverWorkspace.catalog, []);
  assert.deepEqual(serverWorkspace.invoices, []);
  assert.deepEqual(normalize({ quoteDefaults: [{ catalogId: 'starter-item', qty: 2 }] }).quoteDefaults, [{ catalogId: 'starter-item', qty: 2 }], 'installer quote defaults persist with the workspace');
});

test('installer quote defaults prefer adequate core equipment and choose configured AC/DC size bands', () => {
  const source = fs.readFileSync(path.join(root, 'app.js'), 'utf8');
  const { planCatalogEquipment, selectQuoteDefaults } = require('./quote-review');
  assert.match(source, /planCatalogEquipment\(design,\s*db\.catalog\)/, 'run the shared catalog planner in the quote builder');
  assert.match(source, /plan\.accessories/, 'include calculated accessories in the draft');
  assert.match(source, /line\.reviewRequired = true/, 'mark automatic electrical selections for installer review');
  assert.match(source, /reviewQuoteParts/, 'make the accessory picker reachable');
  assert.match(source, /protectionAnswers/, 'use project protection inputs');
  assert.doesNotMatch(source, /manage-quote-defaults/, 'retire fixed defaults');
  assert.match(source, /quoteSizingWarnings/, 'retain visible warnings when no configured electrical size band fits');
  const catalog = [
    { id: 'inv-old', category: 'Inverter', brand: 'Old', name: 'Inverter', capacity: 1, unit: 'kVA', price: 100, cost: 70, stock: 'In stock' },
    { id: 'inv-pref', category: 'Inverter', brand: 'Preferred', name: 'Hybrid', capacity: 2, unit: 'kVA', price: 200, cost: 140, stock: 'In stock' },
    { id: 'bat', category: 'Battery', brand: 'Brand', name: 'Battery', capacity: 5, unit: 'kWh', price: 300, cost: 210, stock: 'In stock' },
    { id: 'panel-old', category: 'Solar panel', brand: 'Old', name: 'Panel', capacity: 600, unit: 'W', price: 50, cost: 35, stock: 'In stock' },
    { id: 'panel-pref', category: 'Solar panel', brand: 'Preferred', name: 'Panel', capacity: 550, unit: 'W', price: 55, cost: 38, stock: 'In stock' },
    { id: 'ac-cable-small', category: 'Cable', name: 'AC cable', dimension: '4 mm²', price: 10, cost: 7, stock: 'In stock' },
    { id: 'ac-cable-large', category: 'Cable', name: 'AC cable', dimension: '6 mm²', price: 15, cost: 11, stock: 'In stock' },
    { id: 'ac-breaker-small', category: 'Breaker', name: 'AC breaker', dimension: '16 A', price: 20, cost: 14, stock: 'In stock' },
    { id: 'ac-breaker-large', category: 'Breaker', name: 'AC breaker', dimension: '32 A', price: 30, cost: 21, stock: 'In stock' },
    { id: 'dc-cable-small', category: 'Cable', name: 'DC cable', dimension: '4 mm²', price: 10, cost: 7, stock: 'In stock' },
    { id: 'dc-cable-large', category: 'Cable', name: 'DC cable', dimension: '6 mm²', price: 15, cost: 11, stock: 'In stock' },
    { id: 'dc-breaker-small', category: 'Breaker', name: 'DC breaker', dimension: '20 A', price: 20, cost: 14, stock: 'In stock', technicalSpecs: { circuit: 3, ratedA: 20, ratedVoltageV: 250, interruptingKa: 6, poles: 2 } },
    { id: 'dc-breaker-large', category: 'Breaker', name: 'DC breaker', dimension: '32 A', price: 30, cost: 21, stock: 'In stock', technicalSpecs: { circuit: 3, ratedA: 32, ratedVoltageV: 600, interruptingKa: 6, poles: 2 } },
    { id: 'bos', category: 'Balance of systems (BoS)', name: 'Pegs and screws', price: 8, cost: 5, stock: 'In stock' }
  ];
  const defaults = [
    { catalogId: 'inv-pref' }, { catalogId: 'panel-pref' }, { catalogId: 'bos', qty: 2 },
    { catalogId: 'ac-cable-small', maxInverterKva: 1.5 }, { catalogId: 'ac-cable-large', maxInverterKva: 3 },
    { catalogId: 'ac-breaker-small', maxInverterKva: 1.5 }, { catalogId: 'ac-breaker-large', maxInverterKva: 3 },
    { catalogId: 'dc-cable-small', maxSolarKw: 1.2 }, { catalogId: 'dc-cable-large', maxSolarKw: 3 },
    { catalogId: 'dc-breaker-small', maxSolarKw: 1.2 }, { catalogId: 'dc-breaker-large', maxSolarKw: 3 }
  ];
  const design = { inverter: 1, battery: 5, pv: 1.1 };
  const equipmentPlan = planCatalogEquipment({ ...design, raw: { peak: 700, inverterTarget: 900 }, assumptions: { pf: 0.8 } }, catalog, { Inverter: ['inv-pref'] });
  assert.equal(equipmentPlan.selected.Inverter?.item.id, undefined, 'incomplete technical data cannot be treated as a compatible nameplate match');
  const presetPlan = selectQuoteDefaults(defaults, catalog, design, 1.1, {
    panelIscA: 14, parallelStrings: 1, arrayIscA: 14, requiredA: 17.5, standardA: 20,
    minimumVoltageV: 200, breakerFactor: 1.25
  });
  for (const id of ['ac-cable-small', 'ac-breaker-small', 'dc-cable-small', 'dc-breaker-small']) assert.ok(presetPlan.lines.some(entry => entry.item.id === id), `selects smallest configured size band covering ${id}`);
  assert.equal(presetPlan.lines.find(entry => entry.item.id === 'bos').quantity, 2, 'copies configured accessory quantities into the quote');
  assert.ok(presetPlan.lines.filter(entry => entry.sizingBasis && entry.item.category !== 'Breaker').every(entry => entry.sizingBasis.includes('Installer preset')), 'provides a sizing basis for automatically selected cable presets');
  assert.ok(presetPlan.lines.find(entry => entry.item.id === 'dc-breaker-small').sizingBasis.includes('panel Isc'), 'records the current and voltage basis for the PV breaker');
});

test('background workspace refresh fetches while dialogs are open and applies safely afterwards', () => {
  const source = fs.readFileSync(path.join(root, 'app.js'), 'utf8');
  const declarations = source.split('\n').filter(line => line.startsWith('function canRefreshWorkspace(') || line.startsWith('function canApplyWorkspaceRefresh('));
  assert.equal(declarations.length, 2, 'find the fetch and apply guards');
  const { canRefresh, canApply } = new Function(`${declarations.join('\n').replace('function canRefreshWorkspace(state)', 'function canRefreshWorkspace(state)')}; return { canRefresh: canRefreshWorkspace, canApply: canApplyWorkspaceRefresh };`)();
  assert.equal(canRefresh({ apiMode: true }), true);
  for (const state of [
    { apiMode: false },
    { apiMode: true, syncPending: 1 },
    { apiMode: true, syncFailed: true }
  ]) assert.equal(canRefresh(state), false, `must defer refresh while ${JSON.stringify(state)}`);
  assert.equal(canRefresh({ apiMode: true, modalOpen: true, editing: true }), true, 'keep polling while a dialog or field is active');
  assert.equal(canApply({ apiMode: true }), true);
  assert.equal(canApply({ apiMode: true, modalOpen: true }), false, 'do not redraw a dialog with unsaved edits');
  assert.equal(canApply({ apiMode: true, editing: true }), false, 'do not redraw while a field has focus');
  assert.ok(source.includes('setInterval(refreshWorkspaceFromServer,10000)'), 'poll the workspace in the background');
  assert.ok(source.includes("document.addEventListener('visibilitychange'"), 'refresh when the installer returns to the tab');
  assert.ok(source.includes('workspaceModalRefreshObserver.observe'), 'apply queued status as soon as a dialog closes');
  assert.ok(source.includes('restoreWorkspaceViewFields(view)'), 'preserve search and filter fields during a safe refresh');
  assert.ok(source.includes('normalizeWorkspaceState(remote.workspace)'), 'normalize refreshed workspace data before rendering');
});

test('modal titles and subtitles escape customer-controlled text', () => {
  const appSource = fs.readFileSync(path.join(root, 'app.js'), 'utf8');
  assert.ok(appSource.includes('<h2>${esc(title)}</h2><p>${esc(subtitle)}</p>'));
  assert.ok(appSource.includes("showModal('Invoice', `${i.id} · ${i.customer}`"));
  assert.ok(appSource.includes('${esc(p.customerRequest.selectedOfferTitle)}'));
  const escapeDeclaration = appSource.split('\n').find(line => line.startsWith('function esc('));
  const escapeHtml = new Function(`${escapeDeclaration}\nreturn esc;`)();
  assert.equal(escapeHtml('<img src=x onerror=alert(1)>'), '&lt;img src=x onerror=alert(1)&gt;');
});

async function startServer(extraEnv = {}, initialStore) {
  const temporaryRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'sunwise-smoke-'));
  const dataDir = path.join(temporaryRoot, 'data');
  if (initialStore) {
    fs.mkdirSync(dataDir);
    fs.writeFileSync(path.join(dataDir, 'store.json'), encodeStore(initialStore, Buffer.from(extraEnv.DATA_ENCRYPTION_KEY, 'base64')));
  }
  let output = '';
  const child = spawn(process.execPath, [path.join(root, 'server.js')], {
    cwd: root,
    env: {
      ...process.env,
      HOST: '127.0.0.1',
      PORT: '0',
      DATA_DIR: dataDir,
      KYC_PRODUCTION_ENABLED: '',
      KYC_RETENTION_DAYS: '',
      KYC_REVIEWER_EMAIL: '',
      KYC_REVIEWER_INSTALLER_ID: '',
      ...extraEnv
    },
    stdio: ['ignore', 'pipe', 'pipe']
  });
  child.stdout.on('data', chunk => { output += chunk.toString(); });
  child.stderr.on('data', chunk => { output += chunk.toString(); });
  try {
    // Serial full-suite runs can spend several seconds starting fresh Node
    // processes on slower Windows machines. Give the child enough time to
    // report a real boot error instead of failing on cold-start contention.
    for (let attempt = 0; attempt < 150; attempt++) {
      if (child.exitCode !== null) throw new Error(`Server exited during startup.\n${output}`);
      const listening = output.match(/Sunwise HTTP server listening on 127\.0\.0\.1:(\d+)/);
      if (listening) {
        const base = `http://127.0.0.1:${listening[1]}`;
        try {
          const response = await fetch(`${base}/`, { signal: AbortSignal.timeout(500) });
          if (response.ok) return { base, origin: extraEnv.PUBLIC_ORIGIN || base, child, temporaryRoot, output: () => output };
        } catch {}
      }
      await sleep(100);
    }
    throw new Error(`Server did not start.\n${output}`);
  } catch (error) {
    child.kill();
    fs.rmSync(temporaryRoot, { recursive: true, force: true });
    throw error;
  }
}

async function stopServer(server) {
  if (server.child.exitCode === null) {
    server.child.kill();
    await Promise.race([once(server.child, 'exit'), sleep(2000)]);
  }
  fs.rmSync(server.temporaryRoot, { recursive: true, force: true });
}

async function api(server, route, { method = 'GET', body, cookie, origin = server.origin, headers: extraHeaders = {} } = {}) {
  const headers = { ...extraHeaders };
  if (body !== undefined) {
    headers['Content-Type'] = 'application/json';
    headers.Origin = origin;
  }
  if (cookie) headers.Cookie = cookie;
  const response = await fetch(`${server.base}${route}`, {
    method,
    headers,
    body: body === undefined ? undefined : JSON.stringify(body),
    signal: AbortSignal.timeout(20000)
  });
  const data = await response.json().catch(() => ({}));
  return { response, data };
}

async function rawGet(url, headers) {
  return new Promise((resolve, reject) => {
    http.get(url, { headers }, response => {
      const chunks = [];
      response.on('data', chunk => chunks.push(chunk));
      response.on('end', () => resolve({ response, body: Buffer.concat(chunks) }));
      response.on('error', reject);
    }).on('error', reject);
  });
}

test('API failures include support request IDs and redact customer bearer URLs from logs', async t => {
  const server = await startServer();
  t.after(() => stopServer(server));
  const storeFile = path.join(server.temporaryRoot, 'data', 'store.json');
  fs.writeFileSync(storeFile, 'not valid workspace data');
  const token = 'A'.repeat(40);
  const { response, data } = await api(server, `/api/customer/${token}`);
  assert.equal(response.status, 500);
  const requestId = response.headers.get('x-request-id');
  assert.match(requestId, /^[0-9a-f-]{36}$/i);
  assert.equal(data.requestId, requestId);
  assert.equal(data.error, 'The request could not be completed.');
  const log = server.output().split('\n').find(line => line.includes('api_request_failed'));
  assert.ok(log, 'write a structured server error record');
  assert.ok(log.includes(requestId));
  assert.ok(log.includes('/api/customer/:token'));
  assert.ok(!log.includes(token), 'never log the customer bearer token');
  assert.ok(!log.includes('not valid workspace data'), 'keep internal failures out of logs and client responses');
});

test('project journal photos require encryption, stay private, and are cleaned up when a project is deleted', async t => {
  const key = Buffer.alloc(32, 7).toString('base64');
  const server = await startServer({ DATA_ENCRYPTION_KEY: key });
  t.after(() => stopServer(server));
  const first = await api(server, '/api/register', { method: 'POST', body: { name: 'Journal Installer', email: 'journal@example.test', password: 'Journal-password-123' } });
  assert.equal(first.response.status, 201);
  const cookie = first.response.headers.get('set-cookie').split(';')[0];
  let workspace = await api(server, '/api/workspace', { cookie });
  const project = { id: 'journal-project', name: 'Journal test', customer: 'Customer', city: 'Lagos', state: 'Lagos', status: 'In progress', items: [], appliances: [], design: {} };
  let saved = await api(server, '/api/workspace', { method: 'PUT', cookie, body: { baseVersion: workspace.data.version, workspace: { ...workspace.data.workspace, projects: [project] } } });
  assert.equal(saved.response.status, 200);

  const photoBytes = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10, 0, 0, 0, 0]);
  let upload = await api(server, `/api/projects/${project.id}/journal-media`, { method: 'POST', cookie, body: { name: 'survey.png', contentType: 'image/png', data: photoBytes.toString('base64') } });
  assert.equal(upload.response.status, 201, JSON.stringify(upload.data));
  const photoId = upload.data.id;
  const image = await fetch(`${server.base}/api/projects/${project.id}/journal-media/${photoId}`, { headers: { Cookie: cookie } });
  assert.equal(image.status, 200);
  assert.equal(image.headers.get('cache-control'), 'private, no-store');
  assert.equal(image.headers.get('x-content-type-options'), 'nosniff');
  assert.deepEqual(Buffer.from(await image.arrayBuffer()), photoBytes);

  const other = await api(server, '/api/register', { method: 'POST', body: { name: 'Other Installer', email: 'other-journal@example.test', password: 'Journal-password-123' } });
  const otherCookie = other.response.headers.get('set-cookie').split(';')[0];
  const denied = await fetch(`${server.base}/api/projects/${project.id}/journal-media/${photoId}`, { headers: { Cookie: otherCookie } });
  assert.equal(denied.status, 404, "photos from another installer's project are not accessible");
  upload = await api(server, `/api/projects/${project.id}/journal-media`, { method: 'POST', cookie, body: { name: 'bad.svg', contentType: 'image/svg+xml', data: '<svg/>' } });
  assert.equal(upload.response.status, 400, 'only supported raster photo types are accepted');

  workspace = await api(server, '/api/workspace', { cookie });
  workspace.data.workspace.projects[0].journal = [{ id: 'entry-1', stage: 'survey', note: 'Site checked', photos: [{ id: photoId }] }];
  saved = await api(server, '/api/workspace', { method: 'PUT', cookie, body: { baseVersion: workspace.data.version, workspace: workspace.data.workspace } });
  assert.equal(saved.response.status, 200);
  const blockedDelete = await api(server, `/api/projects/${project.id}/journal-media/${photoId}`, { method: 'DELETE', cookie, body: {} });
  assert.equal(blockedDelete.response.status, 409, 'a referenced journal photo cannot be deleted on its own');

  workspace = await api(server, '/api/workspace', { cookie });
  saved = await api(server, '/api/workspace', { method: 'PUT', cookie, body: { baseVersion: workspace.data.version, workspace: { ...workspace.data.workspace, projects: [] } } });
  assert.equal(saved.response.status, 200);
  const folder = path.join(server.temporaryRoot, 'data', 'project-media');
  assert.ok(!fs.existsSync(folder) || fs.readdirSync(folder).every(name => fs.readdirSync(path.join(folder, name)).length === 0), 'deleting a project removes its stored private photos');

  const noKey = await startServer();
  t.after(() => stopServer(noKey));
  const noKeyRegistration = await api(noKey, '/api/register', { method: 'POST', body: { name: 'No Key', email: 'nokey@example.test', password: 'Journal-password-123' } });
  const noKeyCookie = noKeyRegistration.response.headers.get('set-cookie').split(';')[0];
  const noKeyWorkspace = await api(noKey, '/api/workspace', { cookie: noKeyCookie });
  const noKeyProject = { ...project, id: 'no-key-project' };
  const noKeySave = await api(noKey, '/api/workspace', { method: 'PUT', cookie: noKeyCookie, body: { baseVersion: noKeyWorkspace.data.version, workspace: { ...noKeyWorkspace.data.workspace, projects: [noKeyProject] } } });
  assert.equal(noKeySave.response.status, 200);
  const refused = await api(noKey, `/api/projects/${noKeyProject.id}/journal-media`, { method: 'POST', cookie: noKeyCookie, body: { name: 'survey.png', contentType: 'image/png', data: photoBytes.toString('base64') } });
  assert.equal(refused.response.status, 503, 'the server refuses to store journal photos in plaintext');
});

test('AI features fail closed when no provider key is configured and load only in installer workspace', async t => {
  const server = await startServer();
  t.after(() => stopServer(server));
  const serverSource = fs.readFileSync(path.join(root, 'server.js'), 'utf8');
  const featureSource = fs.readFileSync(path.join(root, 'workspace-features.js'), 'utf8');
  assert.match(serverSource, /store:\s*false/, 'AI requests should not store response state with the provider');
  assert.match(serverSource, /catalogImportTimeoutMs\(process\.env\.CATALOG_IMPORT_TIMEOUT_MS/, 'catalog extraction timeout is configurable and bounded');
  assert.match(serverSource, /sunwise_catalog_import',\s*\{\s*maxOutputTokens:\s*8000,\s*timeoutMs:\s*catalogImportTimeout,\s*installerId:\s*installer\.id,\s*cacheTtlMs:\s*aiResponseCacheTtlMs\s*\}/, 'catalog extraction gets an extended timeout, installer-scoped spend limit, and identical-upload retry cache');
  assert.match(featureSource, /identical requests may be cached for up to 24 hours in this encrypted workspace/i, 'the explicit file-processing consent explains the temporary retry cache');
  assert.match(serverSource, /responses\/input_tokens/, 'AI input is counted before generating provider-billed output');
  assert.match(serverSource, /reserveCostMicrosForRequest/, 'AI spend preflight reserves result-token allowance before provider generation');
  assert.match(serverSource, /max_tool_calls:\s*1/, 'datasheet lookup bounds provider web-search calls to the reserved context');
  assert.match(serverSource, /setTimeout\(\(\) => controller\.abort\(\), timeoutMs\)/, 'AI request timeout is configurable per workflow');
  assert.match(serverSource, /providerCode:\s*safeCode\(providerError\.code\)/, 'provider failure logs should keep safe error codes for diagnosis');
  assert.match(serverSource, /incomplete catalog preview/, 'truncated model output should tell the installer how to retry');
  for (const stage of ['Site survey', 'Inventory purchased', 'Before installation', 'Installation in progress', 'Project completed']) assert.ok(featureSource.includes(stage), `journal includes the ${stage} stage`);
  assert.match(featureSource, /includeInPortfolio/);
  const registration = await api(server, '/api/register', { method: 'POST', body: { name: 'AI Installer', email: 'ai@example.test', password: 'AI-password-123' } });
  const cookie = registration.response.headers.get('set-cookie').split(';')[0];
  let response = await api(server, '/api/copilot/status', { cookie });
  assert.equal(response.response.status, 200);
  assert.equal(response.data.configured, false);
  assert.equal(response.data.consentAccepted, false);
  response = await api(server, '/api/copilot/consent', { method: 'POST', cookie, body: { accepted: true } });
  assert.equal(response.response.status, 200);
  response = await api(server, '/api/copilot/status', { cookie });
  assert.equal(response.data.consentAccepted, true, 'AI consent is persisted to this installer account');
  const otherRegistration = await api(server, '/api/register', { method: 'POST', body: { name: 'Other Installer', email: 'other-ai@example.test', password: 'Other-AI-password-123' } });
  const otherCookie = otherRegistration.response.headers.get('set-cookie').split(';')[0];
  response = await api(server, '/api/copilot/status', { cookie: otherCookie });
  assert.equal(response.data.consentAccepted, false, 'consent is not shared between installer accounts');
  response = await api(server, '/api/copilot/consent', { method: 'POST', body: { accepted: true } });
  assert.equal(response.response.status, 401, 'consent cannot be changed without an authenticated installer session');
  response = await api(server, '/api/copilot', { method: 'POST', cookie, body: { consent: true, messages: [{ role: 'user', content: 'help' }] } });
  assert.equal(response.response.status, 503);
  response = await api(server, '/api/copilot/consent', { method: 'POST', cookie, body: { accepted: false } });
  assert.equal(response.response.status, 200);
  response = await api(server, '/api/copilot/status', { cookie });
  assert.equal(response.data.consentAccepted, false, 'withdrawing consent clears the account chat and agreement state');
  response = await api(server, '/api/catalog/import-preview', { method: 'POST', cookie, body: { consent: true, name: 'supplier.xlsx', contentType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', data: 'UEsDBA==' } });
  assert.equal(response.response.status, 403);
  const html = await (await fetch(`${server.base}/workspace`)).text();
  assert.match(html, /src="\/workspace-features\.js\?v=\d+"/);
  for (const route of ['/workspace-features.js', '/api/copilot/status']) {
    const result = route.startsWith('/api/') ? await api(server, route, { cookie }) : { response: await fetch(`${server.base}${route}`) };
    assert.equal(result.response.status, 200, `${route} must be available`);
  }
});

test('catalog image import sends a Responses API vision request and gives a usable error when the provider rejects it', async t => {
  let providerStatus = 200;
  let providerResponseMode = 'valid';
  let providerCallCount = 0;
  let capturedRequest;
  const provider = http.createServer((req, res) => {
    let body = '';
    req.setEncoding('utf8');
    req.on('data', chunk => { body += chunk; });
    req.on('end', () => {
      providerCallCount++;
      capturedRequest = { authorization: req.headers.authorization, body: JSON.parse(body) };
      res.writeHead(providerStatus, { 'Content-Type': 'application/json' });
      if (providerStatus === 200 && providerResponseMode === 'valid') res.end(JSON.stringify({ output_text: JSON.stringify({ items: [{ category: 'Solar panel', brand: '', name: 'RT 600W Mono', spec: '', capacity: 600, unit: 'W', warrantyYears: 15, purchaseCost: 20000, sellingPrice: null, sourceText: 'Panel table row 1: RT 600W Mono · Price (NGN/pc): 20,000', confidence: 0.9, duplicateId: null }] }) }));
      else if (providerStatus === 200 && providerResponseMode === 'missing-cost') res.end(JSON.stringify({ output_text: JSON.stringify({ items: [{ category: 'Solar panel', brand: '', name: 'RT 600W Mono', spec: '', capacity: 600, unit: 'W', warrantyYears: 15, purchaseCost: null, sellingPrice: null, sourceText: 'Panel table row 1: RT 600W Mono · Price (NGN/pc): 20,000', priceSourceText: 'Price (NGN/pc): 20,000', datasheetSourceText: '', confidence: 0.9, duplicateId: null, matchReason: '', technicalSpecsJson: '{}' }] }) }));
      else if (providerStatus === 200 && providerResponseMode === 'explicit-selling') res.end(JSON.stringify({ output_text: JSON.stringify({ items: [{ category: 'Solar panel', brand: '', name: 'RT 600W Mono', spec: '', capacity: 600, unit: 'W', warrantyYears: 15, purchaseCost: null, sellingPrice: 20000, sourceText: 'RT 600W Mono · Selling price: ₦20,000', priceSourceText: 'Selling price: ₦20,000', datasheetSourceText: '', confidence: 0.9, duplicateId: null, matchReason: '', technicalSpecsJson: '{}' }] }) }));
      else if (providerStatus === 200 && providerResponseMode === 'wrapped') res.end(JSON.stringify({ output_text: 'Catalog preview:\n```json\n{"items":[]}\n```' }));
      else if (providerStatus === 200 && providerResponseMode === 'incomplete') res.end(JSON.stringify({ status: 'incomplete', output_text: '{"items":[]}' }));
      else res.end(JSON.stringify({ error: { code: 'invalid_image', type: 'invalid_request_error', param: 'input[0].content[1]' } }));
    });
  });
  provider.listen(0, '127.0.0.1');
  await once(provider, 'listening');
  const providerUrl = `http://127.0.0.1:${provider.address().port}/v1/responses`;
  const billingToken = crypto.randomBytes(32).toString('hex');
  const server = await startServer({ SUNWISE_ADMIN_TOKEN: billingToken, NODE_ENV: 'test', OPENAI_API_KEY: 'test-only-key', OPENAI_TEST_ENDPOINT: providerUrl });
  t.after(async () => {
    await stopServer(server);
    await new Promise(resolve => provider.close(resolve));
  });

  const registration = await api(server, '/api/register', { method: 'POST', body: { name: 'Catalog Test', email: 'catalog-image@example.test', password: 'Catalog-image-123' } });
  const cookie = registration.response.headers.get('set-cookie').split(';')[0];
  const upgrade = await api(server, '/api/admin/installers/' + registration.data.installer.id + '/plan', {
    method:'PUT', headers:{ Authorization:'Bearer ' + billingToken }, body:{ plan:'pro', paidThrough:'2099-01-01' }
  });
  assert.equal(upgrade.response.status,200);
  const jpeg = Buffer.from([0xff, 0xd8, 0xff, 0x00, 0x01, 0x02, 0xff, 0xd9]);
  const body = { consent: true, name: 'supplier.jpeg', contentType: 'image/jpeg', data: jpeg.toString('base64') };
  const bodyWithImageVariant = marker => ({ ...body, data: Buffer.concat([jpeg, Buffer.from([marker])]).toString('base64') });

  let response = await api(server, '/api/catalog/import-preview', { method: 'POST', cookie, body });
  assert.equal(response.response.status, 200);
  assert.equal(response.data.items[0].name, 'RT 600W Mono');
  assert.equal(response.data.items[0].purchaseCost, 20000, 'supplier-list prices are returned as purchase costs');
  assert.equal(response.data.items[0].sellingPrice, null, 'supplier price is not duplicated into selling price');
  assert.match(response.data.items[0].sourceText, /Price \(NGN\/pc\): 20,000/);
  assert.equal(capturedRequest.authorization, 'Bearer test-only-key');
  assert.equal(capturedRequest.body.model, 'gpt-6-luna');
  assert.equal(capturedRequest.body.max_output_tokens, 8000);
  const catalogImportContent = capturedRequest.body.input[0].content;
  const imageInput = catalogImportContent.find(item => item.type === 'input_image');
  assert.ok(imageInput, 'the source image is still sent as a vision input');
  assert.match(imageInput.image_url, /^data:image\/jpeg;base64,/);
  assert.match(catalogImportContent.find(item => item.type === 'input_text')?.text || '', /use purchaseCost for supplier\/unit cost and sellingPrice only for explicit retail\/MSRP\/selling prices; never copy one price into both/i, 'the model is instructed to map supplier price columns to purchase cost without duplicating it as a selling price');

  response = await api(server, '/api/catalog/import-preview', { method: 'POST', cookie, body });
  assert.equal(response.response.status, 200);
  assert.equal(response.data.items[0].purchaseCost, 20000);
  assert.equal(providerCallCount, 1, 'repeating an identical image import reuses its encrypted, installer-scoped extraction');

  providerResponseMode = 'missing-cost';
  response = await api(server, '/api/catalog/import-preview', { method: 'POST', cookie, body: bodyWithImageVariant(4) });
  assert.equal(response.response.status, 200);
  assert.equal(response.data.items[0].purchaseCost, 20000, 'a cited unit price is retained as purchase cost when the model leaves that field blank');
  assert.equal(response.data.items[0].sellingPrice, null, 'the cited supplier price is not duplicated into selling price');

  providerResponseMode = 'explicit-selling';
  response = await api(server, '/api/catalog/import-preview', { method: 'POST', cookie, body: bodyWithImageVariant(5) });
  assert.equal(response.response.status, 200);
  assert.equal(response.data.items[0].purchaseCost, null, 'an explicitly labeled selling price is not reclassified as purchase cost');
  assert.equal(response.data.items[0].sellingPrice, 20000);

  providerResponseMode = 'wrapped';
  response = await api(server, '/api/catalog/import-preview', { method: 'POST', cookie, body: { ...bodyWithImageVariant(6), name: 'wrapped.jpeg' } });
  assert.equal(response.response.status, 200, 'a complete JSON object wrapped in a code block is still recoverable');
  assert.deepEqual(response.data.items, []);

  providerResponseMode = 'incomplete';
  response = await api(server, '/api/catalog/import-preview', { method: 'POST', cookie, body: { ...bodyWithImageVariant(7), name: 'incomplete.jpeg' } });
  assert.equal(response.response.status, 502);
  assert.match(response.data.error, /incomplete catalog preview/i);

  providerStatus = 400;
  providerResponseMode = 'valid';
  response = await api(server, '/api/catalog/import-preview', { method: 'POST', cookie, body: { ...bodyWithImageVariant(8), name: 'invalid.jpeg' } });
  assert.equal(response.response.status, 422);
  assert.match(response.data.error, /could not process these files/i);
});

test('installer password changes verify the current password and revoke other sessions', async t => {
  const server = await startServer();
  t.after(() => stopServer(server));
  const originalPassword = 'Original-password-123';
  let result = await api(server, '/api/register', {
    method: 'POST', body: { name: 'Password Test', email: 'password@example.test', password: originalPassword }
  });
  assert.equal(result.response.status, 201);
  const storedCredential = JSON.parse(fs.readFileSync(path.join(server.temporaryRoot, 'data', 'store.json'), 'utf8')).installers[0];
  assert.deepEqual(storedCredential.passwordKdf, { algorithm: 'scrypt', cost: 131072, blockSize: 8, parallelization: 1, keyLength: 64 });
  const currentCookie = result.response.headers.get('set-cookie').split(';')[0];
  result = await api(server, '/api/login', {
    method: 'POST', body: { email: 'password@example.test', password: originalPassword }
  });
  assert.equal(result.response.status, 200);
  const otherCookie = result.response.headers.get('set-cookie').split(';')[0];

  result = await api(server, '/api/account/password', {
    method: 'POST', cookie: currentCookie, body: { currentPassword: 'wrong password', newPassword: 'New-password-456' }
  });
  assert.equal(result.response.status, 401);
  result = await api(server, '/api/account/password', {
    method: 'POST', cookie: currentCookie, body: { currentPassword: originalPassword, newPassword: originalPassword }
  });
  assert.equal(result.response.status, 400);
  result = await api(server, '/api/account/password', {
    method: 'POST', cookie: currentCookie, body: { currentPassword: originalPassword, newPassword: 'New-password-456' }
  });
  assert.equal(result.response.status, 200);
  assert.equal((await api(server, '/api/me', { cookie: currentCookie })).response.status, 200);
  assert.equal((await api(server, '/api/me', { cookie: otherCookie })).response.status, 401);
  for (let attempt = 0; attempt < 8; attempt++) {
    result = await api(server, '/api/account/password', {
      method: 'POST', cookie: currentCookie,
      body: { currentPassword: 'wrong password', newPassword: 'Another-password-789' }
    });
    assert.equal(result.response.status, 401);
  }
  result = await api(server, '/api/account/password', {
    method: 'POST', cookie: currentCookie,
    body: { currentPassword: 'wrong password', newPassword: 'Another-password-789' }
  });
  assert.equal(result.response.status, 429, 'rate-limit repeated password change attempts');
  assert.equal((await api(server, '/api/login', { method: 'POST', body: { email: 'password@example.test', password: originalPassword } })).response.status, 401);
  assert.equal((await api(server, '/api/login', { method: 'POST', body: { email: 'password@example.test', password: 'New-password-456' } })).response.status, 200);
});

test('legacy password credentials upgrade after a successful sign-in', async t => {
  const server = await startServer();
  t.after(() => stopServer(server));
  const password = 'Legacy-password-123';
  const registered = await api(server, '/api/register', {
    method: 'POST', body: { name: 'Legacy Installer', email: 'legacy-password@example.test', password }
  });
  assert.equal(registered.response.status, 201);
  const storePath = path.join(server.temporaryRoot, 'data', 'store.json');
  const state = JSON.parse(fs.readFileSync(storePath, 'utf8'));
  const installer = state.installers[0];
  installer.passwordHash = (await promisify(crypto.scrypt)(password, installer.salt, 64)).toString('hex');
  delete installer.passwordKdf;
  fs.writeFileSync(storePath, JSON.stringify(state));

  const login = await api(server, '/api/login', { method: 'POST', body: { email: installer.email, password } });
  assert.equal(login.response.status, 200);
  let upgraded = JSON.parse(fs.readFileSync(storePath, 'utf8')).installers[0];
  assert.deepEqual(upgraded.passwordKdf, { algorithm: 'scrypt', cost: 131072, blockSize: 8, parallelization: 1, keyLength: 64 });
  assert.notEqual(upgraded.passwordHash, installer.passwordHash);

  const previousState = JSON.parse(fs.readFileSync(storePath, 'utf8'));
  const previousHash = (await promisify(crypto.scrypt)(password, previousState.installers[0].salt, 64, { N: 32768, r: 8, p: 1, maxmem: 64 * 1024 * 1024 })).toString('hex');
  previousState.installers[0].passwordHash = previousHash;
  previousState.installers[0].passwordKdf = { algorithm: 'scrypt', cost: 32768, blockSize: 8, parallelization: 1, keyLength: 64 };
  fs.writeFileSync(storePath, JSON.stringify(previousState));
  const previousLogin = await api(server, '/api/login', { method: 'POST', body: { email: installer.email, password } });
  assert.equal(previousLogin.response.status, 200, 'the previous deployed KDF remains verifiable');
  upgraded = JSON.parse(fs.readFileSync(storePath, 'utf8')).installers[0];
  assert.deepEqual(upgraded.passwordKdf, { algorithm: 'scrypt', cost: 131072, blockSize: 8, parallelization: 1, keyLength: 64 });
  assert.notEqual(upgraded.passwordHash, previousHash, 'previous KDF credentials upgrade after login');
});

test('password change control is present only in the account workspace and uses current-password checks', () => {
  const html = fs.readFileSync(path.join(root, 'index.html'), 'utf8');
  const app = fs.readFileSync(path.join(root, 'app.js'), 'utf8');
  const account = fs.readFileSync(path.join(root, 'account-settings.js'), 'utf8');
  assert.match(html, /class="top-avatar" type="button" data-action="toggle-account-menu"[^>]*aria-haspopup="menu"/);
  assert.match(html, /id="account-menu" role="menu"/);
  assert.match(html, /class="account-menu-item account-settings-button" type="button" role="menuitem" data-action="account-settings" hidden/);
  assert.match(account, /fetch\('\/api\/account\/profile'/);
  assert.match(html, /class="account-menu-item account-password-button" type="button" role="menuitem" data-action="change-password" hidden/);
  assert.match(app, /document\.querySelector\('\.account-password-button'\)\.hidden=false/);
  assert.match(app, /document\.querySelector\('\.account-password-button'\)\.hidden=true/);
  assert.match(app, /name="currentPassword" required maxlength="256" autocomplete="current-password"/);
  assert.match(app, /name="confirmPassword" required minlength="12" maxlength="256" autocomplete="new-password"/);
  assert.match(app, /fetch\('\/api\/account\/password'/);
  assert.match(app, /fetch\('\/api\/account\/kyc'/);
  assert.match(app, /name="documentType" required/);
  assert.match(app, /consent to its use only for installer identity verification/);
  assert.match(app, /encrypted backups may retain it until they expire after deletion/);
  const features = fs.readFileSync(path.join(root, 'workspace-features.js'), 'utf8');
  assert.match(app, /A designated platform admin reviews each submission manually/);
  assert.match(features, /Review installer identity submissions/);
  assert.match(features, /never approved automatically/);
  assert.match(features, /status\.retentionDays/);
  assert.match(app, /Production uploads require configured 730-day retention and an assigned reviewer/);
  assert.match(app, /kyc\.expiresAt/);
  assert.match(app, /data-action="delete-kyc"/);
});

test('installer profile settings persist business contact details without changing the login email', async t => {
  const server = await startServer();
  t.after(() => stopServer(server));
  let result = await api(server, '/api/register', {
    method: 'POST', body: { name: 'Profile Test', email: 'profile@example.test', password: 'Profile-password-123' }
  });
  assert.equal(result.response.status, 201);
  const cookie = result.response.headers.get('set-cookie').split(';')[0];
  result = await api(server, '/api/account/profile', {
    method: 'PUT', cookie,
    body: { name: 'Profile Test Updated', businessName: 'Bright Roof Solar', phone: '+2348000000000', address: 'Ikeja, Lagos', serviceArea: 'Lagos, Ogun' }
  });
  assert.equal(result.response.status, 200);
  assert.equal(result.data.name, 'Profile Test Updated');
  assert.equal(result.data.businessProfile.businessName, 'Bright Roof Solar');
  let current = await api(server, '/api/me', { cookie });
  assert.equal(current.data.name, 'Profile Test Updated');
  assert.equal(current.data.email, 'profile@example.test');
  assert.equal(current.data.businessProfile.phone, '+2348000000000');
  result = await api(server, '/api/account/profile', {
    method: 'PUT', cookie,
    body: { name: 'x'.repeat(101), businessName: '', phone: '', address: '', serviceArea: '' }
  });
  assert.equal(result.response.status, 400);
  result = await api(server, '/api/account/profile', { method: 'PUT', cookie, body: null });
  assert.equal(result.response.status, 400, 'reject JSON null as an invalid request object');
});

test('account settings have a clear responsive verification layout and expose the loaded helper script', () => {
  const shell = fs.readFileSync(path.join(root, 'index.html'), 'utf8');
  const account = fs.readFileSync(path.join(root, 'account-settings.js'), 'utf8');
  const app = fs.readFileSync(path.join(root, 'app.js'), 'utf8');
  const server = fs.readFileSync(path.join(root, 'server.js'), 'utf8');
  const styles = fs.readFileSync(path.join(root, 'styles.css'), 'utf8');
  assert.match(shell, /account-settings\.js\?v=\d+/);
  assert.match(shell, /<script src="\/app\.js\?v=\d+"><\/script>/);
  assert.match(account, /class="settings-section"/);
  assert.match(account, /Email codes are unavailable until an email API or SMTP provider is configured/);
  assert.match(account, /SMS codes are unavailable until Messaging\.ng or Twilio is configured/);
  assert.match(account, /A one-time SMS code will be sent via/);
  assert.match(account, /fetch\('\/api\/me'.*cache: 'no-store'/, 'reload the persisted installer profile when settings open');
  assert.match(account, /window\.saveInstallerProfileDraft = function/);
  assert.match(account, /Verified business details are locked\. Contact Sunwise support to request a correction\./);
  assert.match(account, /contacts\.emailVerified \? ' disabled/);
  assert.match(account, /contacts\.phoneVerified \? ' disabled/);
  assert.match(account, /businessDetailsLocked \? ' disabled/);
  assert.doesNotMatch(account, /data-action="(?:edit|finish|cancel)-business-profile-edit"/);
  assert.match(account, /function setProfileIdentityLock\(locked\)[\s\S]*?if \(field\) field\.disabled = locked;/);
  assert.match(account, /if \(field\) field\.disabled = true/);
  assert.match(account, /\['Business details', contacts\.profileComplete/);
  assert.match(account, /data-action="edit-verified-contact"/);
  assert.match(account, /Keep the active verified number in the profile until the replacement OTP succeeds/);
  assert.match(account, /Saved automatically\./);
  assert.match(account, /setTimeout\(\(\) => window\.saveInstallerProfileDraft\(form\)/, 'autosave profile fields after typing pauses');
  assert.match(account, /Platform reviewer account/);
  assert.match(account, /data-action="open-kyc-review"/);
  assert.match(account, /\$\{isKycReviewer\s*\?/);
  assert.match(account, /class="verification-summary"/);
  assert.match(account, /Profile details save automatically\./);
  assert.match(styles, /\.account-settings-form input:disabled,\.account-settings-form textarea:disabled/);
  assert.match(server, /emailVerificationDeliveryError/);
  assert.match(server, /SMTP server rejected its login/);
  assert.match(server, /SMTP provider rejected the sender address/);
  assert.match(app, /await window\.saveInstallerProfileDraft\(form\);const response=await fetch\('\/api\/account\/verification/,
    'save the current profile before requesting or confirming contact verification');
  assert.match(styles, /\.account-profile-grid\{align-items:start;gap:15px\}/);
  assert.match(styles, /\.verification-summary\{display:grid;grid-template-columns:repeat\(3,minmax\(0,1fr\)\)/);
  assert.match(styles, /max-height:calc\(100dvh - 16px\)/);
});

test('Messaging.ng delivers phone verification codes through the approved transactional route', async t => {
  let smsRequest = null, smsStatus = 200, smsAccepted = true, smsError = 'sender id not approved', smsResponse = null;
  const provider = http.createServer(async (req, res) => {
    let body = '';
    for await (const chunk of req) body += chunk;
    smsRequest = { url: req.url, headers: req.headers, body: JSON.parse(body) };
    res.writeHead(smsStatus, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify(smsResponse || (smsStatus === 200 ? { accepted: smsAccepted ? [{ recipient: '2348012345678' }] : [], failures: [] } : { error: smsError })));
  });
  provider.listen(0, '127.0.0.1');
  await once(provider, 'listening');
  t.after(() => new Promise(resolve => provider.close(resolve)));
  const providerBase = `http://127.0.0.1:${provider.address().port}/api/v1`;
  const server = await startServer({
    NODE_ENV: 'test',
    MESSAGING_NG_PUBLIC_KEY: 'pk_test_sunwise',
    MESSAGING_NG_SECRET_KEY: 'secret_test_sunwise',
    MESSAGING_NG_SENDER_ID: 'Sunwise',
    MESSAGING_NG_TEST_BASE_URL: providerBase
  });
  t.after(() => stopServer(server));
  const registered = await api(server, '/api/register', { method: 'POST', body: { name: 'Messaging Installer', email: 'messaging@example.test', password: 'Messaging-password-12345' } });
  const cookie = registered.response.headers.get('set-cookie').split(';')[0];
  let result = await api(server, '/api/account/verification', { cookie });
  assert.equal(result.data.phoneConfigured, true);
  assert.equal(result.data.phoneProvider, 'messaging.ng');
  // Some live Messaging.ng responses contain a reference/status but omit an
  // accepted array; a clean HTTP 2xx must keep the delivered OTP verifiable.
  smsResponse = { status: 'accepted', reference: 'MSG-TEST-123' };
  result = await api(server, '/api/account/verification/phone/request', { method: 'POST', cookie, body: { phone: '+2348012345678' } });
  assert.equal(result.response.status, 200, JSON.stringify({ data: result.data, logs: server.output() }));
  assert.equal(smsRequest.url, '/api/v1/messages/send');
  assert.equal(smsRequest.headers['x-public-key'], 'pk_test_sunwise');
  assert.equal(smsRequest.headers.authorization, 'Bearer secret_test_sunwise');
  assert.deepEqual(smsRequest.body.recipients, ['2348012345678']);
  assert.equal(smsRequest.body.sender_id, 'Sunwise');
  assert.equal(smsRequest.body.channel, 'sms');
  assert.equal(smsRequest.body.route, 'transactional');
  const code = smsRequest.body.body.match(/code is (\d{6})/)?.[1];
  assert.ok(code, 'send a six-digit code in the SMS body');
  assert.doesNotMatch(JSON.stringify(result.data), new RegExp(code), 'do not return the verification code to the browser');
  smsResponse = null;
  smsStatus = 422;
  smsResponse = { errors: [{ field: 'route', message: `Invalid route for +2348012345678; OTP ${code}` }] };
  result = await api(server, '/api/account/verification/phone/request', { method: 'POST', cookie, body: { phone: '+2348012345678' } });
  assert.equal(result.response.status, 502);
  assert.match(result.data.error, /Invalid route/);
  assert.doesNotMatch(result.data.error, /2348012345678|\b\d{6}\b/, 'provider errors must not echo a phone number or OTP');
  smsStatus = 200;
  smsResponse = null;
  result = await api(server, '/api/account/verification/phone/confirm', { method: 'POST', cookie, body: { code } });
  assert.equal(result.response.status, 200);
  assert.equal(result.data.contactVerification.phoneVerified, true);
  assert.equal(result.data.businessProfile.phone, '+2348012345678');
  result = await api(server, '/api/account/profile', {
    method: 'PUT', cookie,
    body: { name: 'Messaging Installer', businessName: '', phone: '+2348098765432', address: '', serviceArea: '' }
  });
  assert.equal(result.response.status, 409, 'a verified phone cannot be replaced through ordinary profile edits');
  assert.match(result.data.error, /Use Change phone/);
  result = await api(server, '/api/me', { cookie });
  assert.equal(result.data.businessProfile.phone, '+2348012345678', 'rejected edits must preserve the verified phone');
  result = await api(server, '/api/account/verification/phone/confirm', { method: 'POST', cookie, body: { code, phone: '+2348012345678' } });
  assert.equal(result.response.status, 200, 'retrying after a successful verification should recover if the first response was lost');
  assert.equal(result.data.alreadyVerified, true);
  assert.equal(result.data.contactVerification.phoneVerified, true);
  result = await api(server, '/api/account/verification/phone/confirm', { method: 'POST', cookie, body: { code, phone: '+2348098765432' } });
  assert.equal(result.response.status, 400, 'an idempotent retry must be bound to the already verified phone');

  const errorAccount = await api(server, '/api/register', { method: 'POST', body: { name: 'SMS Error Installer', email: 'sms-errors@example.test', password: 'Messaging-password-12345' } });
  const errorCookie = errorAccount.response.headers.get('set-cookie').split(';')[0];
  smsStatus = 403;
  result = await api(server, '/api/account/verification/phone/request', { method: 'POST', cookie: errorCookie, body: { phone: '+2348098765432' } });
  assert.equal(result.response.status, 502);
  assert.match(result.data.error, /sender ID/i);
  smsStatus = 402;
  smsError = 'wallet balance insufficient';
  result = await api(server, '/api/account/verification/phone/request', { method: 'POST', cookie: errorCookie, body: { phone: '+2348098765432' } });
  assert.equal(result.response.status, 502);
  assert.match(result.data.error, /wallet may need funding/);

  smsStatus = 200;
  result = await api(server, '/api/account/verification/phone/request', { method: 'POST', cookie, body: { phone: '+2348098765432' } });
  assert.equal(result.response.status, 200);
  const replacementCode = smsRequest.body.body.match(/code is (\d{6})/)?.[1];
  assert.ok(replacementCode, 'send a new code for the replacement phone');
  result = await api(server, '/api/account/verification/phone/confirm', { method: 'POST', cookie, body: { code: replacementCode, phone: '+2348098765432' } });
  assert.equal(result.response.status, 200);
  assert.equal(result.data.businessProfile.phone, '+2348098765432');
  assert.equal(result.data.contactVerification.phoneVerified, true, 'replace the verified contact only after the OTP succeeds');
});

test('Resend sends email verification over HTTPS and reports sender or credential errors safely', async t => {
  let request = null, responseStatus = 200;
  const provider = http.createServer(async (req, res) => {
    let body = '';
    for await (const chunk of req) body += chunk;
    request = { url: req.url, headers: req.headers, body: JSON.parse(body) };
    res.writeHead(responseStatus, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify(responseStatus === 200 ? { id: 're_test_message' } : { message: 'private provider response' }));
  });
  provider.listen(0, '127.0.0.1');
  await once(provider, 'listening');
  t.after(() => new Promise(resolve => provider.close(resolve)));
  const server = await startServer({
    NODE_ENV: 'test',
    RESEND_API_KEY: 're_test_sunwise_key',
    RESEND_FROM: 'Sunwise <verify@example.test>',
    RESEND_TEST_ENDPOINT: `http://127.0.0.1:${provider.address().port}/emails`
  });
  t.after(() => stopServer(server));
  const registered = await api(server, '/api/register', { method: 'POST', body: { name: 'Resend Installer', email: 'resend@example.test', password: 'Resend-password-12345' } });
  const cookie = registered.response.headers.get('set-cookie').split(';')[0];
  let result = await api(server, '/api/account/verification', { cookie });
  assert.equal(result.data.emailConfigured, true);
  result = await api(server, '/api/account/verification/email/request', { method: 'POST', cookie, body: { email: 'resend@example.test' } });
  assert.equal(result.response.status, 200, JSON.stringify({ data: result.data, logs: server.output() }));
  assert.equal(request.url, '/emails');
  assert.equal(request.headers.authorization, 'Bearer re_test_sunwise_key');
  assert.deepEqual(request.body.to, ['resend@example.test']);
  assert.equal(request.body.from, 'Sunwise <verify@example.test>');
  assert.match(request.body.text, /verification code is \d{6}/);
  const code = request.body.text.match(/code is (\d{6})/)?.[1];
  assert.ok(code);
  assert.doesNotMatch(JSON.stringify(result.data), new RegExp(code), 'never return the OTP in the API response');
  responseStatus = 422;
  result = await api(server, '/api/account/verification/email/request', { method: 'POST', cookie, body: { email: 'resend@example.test' } });
  assert.equal(result.response.status, 502);
  assert.match(result.data.error, /Verify the sending domain.*RESEND_FROM/);
  assert.doesNotMatch(JSON.stringify(result.data), /private provider response|re_test_sunwise_key/);
  assert.doesNotMatch(server.output(), /re_test_sunwise_key|private provider response/);
});

test('government ID documents require encryption, remain private, and can be removed', async t => {
  const key = crypto.randomBytes(32).toString('base64');
  const server = await startServer({ DATA_ENCRYPTION_KEY: key, KYC_RETENTION_DAYS: '30', ID_UPLOAD_DAILY_LIMIT: '5' });
  t.after(() => stopServer(server));
  const registered = await api(server, '/api/register', { method: 'POST', body: { name: 'KYC Installer', email: 'kyc@example.test', password: 'Kyc-password-12345' } });
  const cookie = registered.response.headers.get('set-cookie').split(';')[0];
  const frontBytes = Buffer.from('%PDF-1.4\nprivate-test-id-marker\n%%EOF', 'utf8');
  const front = { name: 'identity.pdf', type: 'application/pdf', data: frontBytes.toString('base64') };
  let result = await api(server, '/api/account/kyc', { method: 'POST', cookie, body: { documentType: 'National ID (NIN)', consent: true, front: { ...front, data: Buffer.from('not a PDF').toString('base64') } } });
  assert.equal(result.response.status, 400, 'validate file signatures rather than trusting the supplied MIME type');
  result = await api(server, '/api/account/kyc', { method: 'POST', cookie, body: { documentType: 'National ID (NIN)', consent: true, front } });
  assert.equal(result.response.status, 201);
  assert.equal(result.data.kyc.status, 'Pending verification');
  assert.equal(result.data.kyc.documents[0].name, 'identity.pdf');
  assert.equal(Date.parse(result.data.kyc.expiresAt) - Date.parse(result.data.kyc.submittedAt), 30 * 24 * 60 * 60 * 1000);
  result = await api(server, '/api/account/kyc', { cookie });
  assert.equal(result.response.status, 200);
  assert.equal(result.data.kyc.documents[0].slot, 'front');
  assert.ok(result.data.kyc.expiresAt);
  assert.equal(JSON.stringify(result.data).includes('encrypted'), false);
  const storeText = fs.readFileSync(path.join(server.temporaryRoot, 'data', 'store.json'), 'utf8');
  assert.equal(storeText.includes('private-test-id-marker'), false, 'ID content must not appear in workspace storage in plaintext');
  assert.equal((await api(server, '/api/me', { cookie })).data.kyc, undefined);
  result = await api(server, '/api/account/kyc', { method: 'POST', cookie, body: { documentType: 'National ID (NIN)', consent: false, front } });
  assert.equal(result.response.status, 400, 'submission requires explicit consent');
  for (let attempt = 0; attempt < 2; attempt++) {
    result = await api(server, '/api/account/kyc', { method: 'POST', cookie, body: { documentType: 'National ID (NIN)', consent: true, front } });
    assert.equal(result.response.status, 201);
  }
  result = await api(server, '/api/account/kyc', { method: 'POST', cookie, body: { documentType: 'National ID (NIN)', consent: true, front } });
  assert.equal(result.response.status, 429, 'throttle repeated document submissions');
  const storePath = path.join(server.temporaryRoot, 'data', 'store.json');
  const state = decodeStore(fs.readFileSync(storePath, 'utf8'), Buffer.from(key, 'base64'), { requireEncryption: true });
  delete state.installers.find(item => item.email === 'kyc@example.test').kyc.expiresAt;
  fs.writeFileSync(storePath, encodeStore(state, Buffer.from(key, 'base64')));
  result = await api(server, '/api/account/profile', { method: 'PUT', cookie, body: { name: 'KYC Installer', businessName: '', phone: '', address: '', serviceArea: '' } });
  assert.equal(result.response.status, 200);
  result = await api(server, '/api/account/kyc', { cookie });
  assert.equal(Date.parse(result.data.kyc.expiresAt) - Date.parse(result.data.kyc.submittedAt), 30 * 24 * 60 * 60 * 1000, 'legacy submissions receive an expiry based on their original submission date');
  const expiredState = decodeStore(fs.readFileSync(storePath, 'utf8'), Buffer.from(key, 'base64'), { requireEncryption: true });
  expiredState.installers.find(item => item.email === 'kyc@example.test').kyc.expiresAt = new Date(Date.now() - 1000).toISOString();
  fs.writeFileSync(storePath, encodeStore(expiredState, Buffer.from(key, 'base64')));
  result = await api(server, '/api/account/profile', { method: 'PUT', cookie, body: { name: 'KYC Installer', businessName: '', phone: '', address: '', serviceArea: '' } });
  assert.equal(result.response.status, 200);
  assert.equal((await api(server, '/api/account/kyc', { cookie })).data.kyc, null, 'an expired submission is purged from active workspace data on the next save');
  result = await api(server, '/api/account/kyc', { method: 'DELETE', cookie });
  assert.equal(result.response.status, 200);
  assert.equal((await api(server, '/api/account/kyc', { cookie })).data.kyc, null);
});

test('production pauses KYC APIs until production intake is explicitly enabled', async t => {
  const key = crypto.randomBytes(32).toString('base64');
  const server = await startServer({ NODE_ENV: 'production', STORAGE_BACKEND: 'file', PUBLIC_ORIGIN: 'https://sunwise.example', DATA_ENCRYPTION_KEY: key, KYC_RETENTION_DAYS: '730', KYC_REVIEWER_INSTALLER_ID: crypto.randomUUID(), FEATURE_ID_UPLOAD: 'true' });
  t.after(() => stopServer(server));
  const registered = await api(server, '/api/register', { method: 'POST', body: { name: 'Paused KYC Installer', email: 'paused-kyc@example.test', password: 'Paused-kyc-password-12345' } });
  assert.equal(registered.response.status, 201);
  const cookie = registered.response.headers.get('set-cookie').split(';')[0];
  assert.equal((await api(server, '/api/account/kyc', { cookie })).response.status, 404);
  assert.equal((await api(server, '/api/account/kyc', { method: 'POST', cookie, body: {} })).response.status, 404);
  assert.equal((await api(server, '/api/admin/kyc', { cookie })).response.status, 404);
  const workspace = await api(server, '/api/workspace', { cookie });
  assert.equal(workspace.response.status, 403, 'production workspace access requires verified contact methods even when ID intake is paused');
  assert.equal(workspace.data.code, 'workspace_identity_required');
  const accountSettings = fs.readFileSync(path.join(root, 'app.js'), 'utf8').split('\n').find(line => line.startsWith('async function openAccountSettings()')) || '';
  assert.match(accountSettings, /response\.status===404\)\{kycEnabled=false/);
  assert.match(accountSettings, /if\(!kycEnabled\)document\.querySelector\('\.account-kyc'\)\?\.remove\(\)/);
});

test('account settings show verified contacts without an error when identity intake is disabled', async () => {
  const source = fs.readFileSync(path.join(root, 'account-settings.js'), 'utf8').split('let profileAutosaveTimer')[0];
  const contacts = { emailVerified: true, phoneVerified: true, profileComplete: true };
  for (const [response, message, expectsError] of [
    [{ status: 404, ok: false }, 'Identity checks are not open yet.', false],
    [{ status: 503, ok: false }, 'We could not load identity verification.', true]
  ]) {
    const messages = [];
    let body;
    const context = vm.createContext({
      window: {}, apiMode: true,
      activeInstaller: { email: 'installer@example.test', contactVerification: contacts },
      fetch: async url => url === '/api/me' ? { ok: true, json: async () => ({ contactVerification: contacts }) } : response,
      esc: value => String(value ?? ''), toast: message => messages.push(message),
      showModal: (title, description, html) => { body = html; },
      businessDetailsLocked: false, businessDetailsEditing: false, businessDetailsSnapshot: null
    });
    vm.runInContext(source, context);
    await context.window.openAccountSettings();
    assert.ok(body.includes(message));
    assert.match(body, /This email is verified\./);
    assert.doesNotMatch(body, /Complete verification prerequisites|id="kyc-form"|How we protect your documents|Uploaded identity documents/);
    assert.equal(messages.length, expectsError ? 1 : 0);
  }
});

test('workspace save feedback waits for a confirmed result', async () => {
  const app = fs.readFileSync(path.join(root, 'app.js'), 'utf8');
  const html = fs.readFileSync(path.join(root, 'index.html'), 'utf8');
  const worker = fs.readFileSync(path.join(root, 'service-worker.js'), 'utf8');
  const css = fs.readFileSync(path.join(root, 'action-feedback.css'), 'utf8');
  const appScript = html.match(/<script src="\/app\.js\?v=\d+"><\/script>/)?.[0];
  assert.ok(appScript && html.indexOf('/action-feedback.js?v=1') > 0 && html.indexOf('/action-feedback.js?v=1') < html.indexOf(appScript));
  assert.match(worker, /action-feedback\.css\?v=1.*action-feedback\.js\?v=1/);
  assert.match(css, /prefers-reduced-motion: no-preference/);
  const start = app.indexOf('function setWorkspaceSyncStatus(');
  const save = app.slice(start, app.indexOf("window.addEventListener('beforeunload'", start));
  for (const ok of [true, false]) {
    const notices = [], statuses = [];
    let finishCount = 0, respond;
    const response = new Promise(resolve => { respond = resolve; });
    const context = vm.createContext({
      apiMode: true, apiVersion: 1, activeInstaller: {}, syncPending: 0, syncFailed: false,
      syncQueue: Promise.resolve(), db: {}, document: { querySelector: () => ({}) },
      SunwiseFeedback: { beginNotice: () => () => { finishCount++; }, setStatus: (element, message, state) => statuses.push(state) },
      checkWorkspaceIdentityBlock: async () => false,
      fetch: async () => response, toast: (message, error) => notices.push({message, error: !!error})
    });
    vm.runInContext(save, context);
    const result = context.saveState('Survey saved.');
    assert.deepEqual(statuses, ['progress']);
    assert.deepEqual(notices, []);
    respond({ ok, status: ok ? 200 : 503, json: async () => ({ version: 2 }) });
    assert.equal(await result, ok);
    assert.equal(finishCount, 1);
    assert.deepEqual(statuses, ['progress', ok ? 'success' : 'failure']);
    assert.equal(notices.length, 1);
    assert.equal(notices[0].error, !ok);
    if (ok) assert.equal(notices[0].message, 'Survey saved.');
  }
});

test('workspace gate checks contact verification and keeps government ID optional', async () => {
  const source = fs.readFileSync(path.join(root, 'app.js'), 'utf8');
  const gate = source.slice(source.indexOf('function showWorkspaceIdentityGate('), source.indexOf('async function checkWorkspaceIdentityBlock('));
  assert.match(gate, /<button[^>]+data-action="check-identity-status">Check status<\/button>/);
  assert.match(gate, /data-identity-status role="status"/);
  const cases = [
    { auto: true, contacts: { emailVerified: false, phoneVerified: false }, text: 'Verify your email and phone in Account settings to open your workspace. ID verification is optional.' },
    { auto: true, contacts: { emailVerified: true, phoneVerified: false }, text: 'Verify your phone in Account settings to open your workspace. ID verification is optional.' },
    { auto: true, contacts: { emailVerified: true, phoneVerified: true }, text: 'Your email and phone are verified. Opening your workspace…', opens: true },
    { reviewer: true, review: { submissions: [{ status: 'Verified' }] }, text: 'Your review queue has no pending identity requests.' },
    { reviewer: true, review: { submissions: [{ status: 'Pending verification' }] }, text: '1 identity request is in your review queue.' },
    { reviewError: true, text: 'Could not check verification status. Try again.' },
    { signedOut: true },
  ];
  for (const scenario of cases) {
    const status = {
      hidden: true, textContent: '',
      append(...nodes) { this.textContent += nodes.map(node => typeof node === 'string' ? node : node.textContent).join(''); }
    };
    const requests = [];
    const button = { isConnected: true, disabled: false, closest: () => ({ querySelector: () => status }) };
    const installer = {
      id: 'synthetic-installer', identityReviewer: !!scenario.reviewer,
      workspaceAccessRequired: !!scenario.reviewer || (!scenario.devMode && (!scenario.contacts?.emailVerified || !scenario.contacts?.phoneVerified)),
      contactVerification: scenario.contacts || { emailVerified: false, phoneVerified: false }
    };
    let shownAuth, enteredWorkspace;
    const authRoot = { innerHTML: '' };
    const appointmentLink = {};
    const context = vm.createContext({
      activeInstaller: installer, authView: 'login',
      clearServerWorkspaceCaches() {}, closeModal() {},
      SunwiseFeedback: { beginButton: () => () => {} },
      document: {
        addEventListener() {},
        body: { classList: { add() {} } },
        querySelector: selector => selector === '#auth-root' ? authRoot : button,
        createElement: () => appointmentLink
      },
      showAuth: message => { shownAuth = message; },
      loadInstallerWorkspace: async account => { enteredWorkspace = account; },
      fetch: async (route, options) => {
        assert.equal(button.disabled, true);
        assert.equal(options.cache, 'no-store');
        requests.push(route);
        if (route === '/api/me') return scenario.signedOut ? { status: 401 } : { ok: !scenario.reviewError, json: async () => installer };
        return { ok: !scenario.reviewError, json: async () => scenario.review };
      }
    });
    vm.runInContext(gate, context);
    if (scenario.auto) await context.showWorkspaceIdentityGate(installer);
    else await context.refreshIdentityStatus(button);
    if (scenario.review?.contactEmail) assert.equal(appointmentLink.href, 'mailto:support@example.test');
    assert.equal(button.disabled, false);
    assert.equal(status.hidden, false);
    const expected = scenario.auto ? [] : ['/api/me'];
    if (scenario.reviewer && !scenario.auto && !scenario.signedOut && !scenario.reviewError) expected.push('/api/admin/kyc');
    assert.deepEqual(requests, expected);
    if (scenario.opens) {
      assert.equal(enteredWorkspace.id, installer.id);
      assert.equal(enteredWorkspace.workspaceAccessRequired, false);
    }
    else if (scenario.signedOut) assert.match(shownAuth, /Your session has ended/);
    else assert.ok(status.textContent.includes(scenario.text), status.textContent);
  }
});

test('production KYC requires a published notice and an existing dedicated reviewer', async t => {
  const ownerId = crypto.randomUUID(), reviewerId = crypto.randomUUID();
  const ownerToken = crypto.randomBytes(32).toString('base64url'), reviewerToken = crypto.randomBytes(32).toString('base64url');
  const verifiedAt = new Date().toISOString();
  const owner = {
    id: ownerId, name: 'Synthetic Installer', email: 'owner@example.test',
    ...await require('./server/security').createPasswordCredential('Synthetic-account-password-15'),
    workspace: { projects: [], catalog: [], invoices: [], customCategories: [] }, version: 1,
    businessProfile: { phone: '+2348000000100', businessName: 'Synthetic Solar', address: 'Test address' },
    contactVerification: {
      email: { address: 'owner@example.test', verifiedAt },
      phone: { number: '+2348000000100', verifiedAt }
    }
  };
  const reviewer = { id: reviewerId, name: 'Synthetic Reviewer', email: 'reviewer@example.test' };
  const session = (token, installerId) => ({ hash: crypto.createHash('sha256').update(token).digest('hex'), installerId, expires: Date.now() + 60000 });
  const initialStore = {
    installers: [owner, reviewer],
    sessions: [session(ownerToken, ownerId), session(reviewerToken, reviewerId)],
    config: { public_business: {
      registeredName: 'Synthetic Platform', registrationNumber: 'TEST-1', businessAddress: 'Test address',
      contactEmail: 'support@example.test', whatsappE164: '+2348000000200',
      privacyUrl: 'https://sunwise.example/privacy', termsUrl: 'https://sunwise.example/terms'
    } }
  };
  const env = {
    NODE_ENV: 'production', STORAGE_BACKEND: 'file', PUBLIC_ORIGIN: 'https://sunwise.example',
    DATA_ENCRYPTION_KEY: crypto.randomBytes(32).toString('base64'), KYC_RETENTION_DAYS: '730',
    KYC_REVIEWER_INSTALLER_ID: reviewerId, KYC_PRODUCTION_ENABLED: 'true'
  };
  const ownerCookie = 'sunwise_session=' + ownerToken, reviewerCookie = 'sunwise_session=' + reviewerToken;
  const upload = {
    documentType: 'National ID (NIN)', consent: true,
    front: { name: 'synthetic.pdf', type: 'application/pdf', data: Buffer.from('%PDF-1.4\n%%EOF').toString('base64') }
  };
  for (const [label, settings, state] of [
    ['missing privacy notice', env, { ...initialStore, config: {} }],
    ['unknown reviewer ID', { ...env, KYC_REVIEWER_INSTALLER_ID: crypto.randomUUID() }, initialStore]
  ]) {
    await t.test(label, async subtest => {
      const server = await startServer(settings, state);
      subtest.after(() => stopServer(server));
      const status = await api(server, '/api/account/kyc', { cookie: ownerCookie });
      assert.equal(status.data.intakePaused, true);
      assert.equal(status.data.submissionEnabled, false);
      assert.equal((await api(server, '/api/account/kyc', { method: 'POST', cookie: ownerCookie, body: upload })).response.status, 503);
    });
  }
  await t.test('published legal links and expired in-person results work in production', async subtest => {
    const reviewedAt = new Date(Date.now() - 731 * 24 * 60 * 60 * 1000).toISOString();
    const expiredOwner = { ...owner, kyc: {
      method: 'in-person', status: 'Verified', submittedAt: reviewedAt, reviewedAt, reviewerId
    } };
    const server = await startServer({
      ...env, KYC_RETENTION_DAYS: '', KYC_IN_PERSON_REVIEW: 'true',
      SUNWISE_PUBLIC_BUSINESS_JSON: JSON.stringify(initialStore.config.public_business)
    }, { ...initialStore, installers: [expiredOwner, reviewer], config: {} });
    subtest.after(() => stopServer(server));
    const { data } = await api(server, '/api/public/landing');
    assert.deepEqual(data.business, initialStore.config.public_business);
    const notice = await fetch(server.base + '/privacy');
    assert.equal(notice.status, 200);
    assert.match(await notice.text(), /730 days from the decision/);
    const terms = await fetch(server.base + '/terms');
    assert.equal(terms.status, 200);
    assert.match(await terms.text(), /new and existing installers/);
    const expired = await api(server, '/api/account/kyc', { cookie: ownerCookie });
    assert.equal(expired.data.kyc, null);
    assert.equal(expired.data.submissionEnabled, true);
    assert.equal((await api(server, '/api/workspace', { cookie: ownerCookie })).response.status, 200, 'expired government ID results do not block an installer with verified contacts');
  });

  await t.test('in-person reviews retain only decisions and block file routes', async subtest => {
    const server = await startServer({ ...env, KYC_IN_PERSON_REVIEW: 'true' }, initialStore);
    subtest.after(() => stopServer(server));
    const requestPath = '/api/account/kyc/request';
    const request = cookie => api(server, requestPath, { method: 'POST', cookie, headers: { Origin: server.origin } });
    const queue = cookie => api(server, '/api/admin/kyc', { cookie });
    const review = (cookie, body) => api(server, '/api/admin/kyc/review', { method: 'POST', cookie, body });
    const getStatus = () => api(server, '/api/account/kyc', { cookie: ownerCookie });
    const startingStatus = (await getStatus()).data;
    assert.equal(startingStatus.mode, 'in-person');
    assert.equal(startingStatus.contactEmail, initialStore.config.public_business.contactEmail);
    assert.equal((await api(server, '/api/account/kyc', { method: 'POST', cookie: ownerCookie, body: upload })).response.status, 404);
    assert.equal((await api(server, '/api/admin/kyc/document', { cookie: reviewerCookie })).response.status, 404);
    assert.equal((await api(server, requestPath, { method: 'POST', cookie: ownerCookie, body: upload })).response.status, 400);
    assert.equal((await request(reviewerCookie)).response.status, 403);
    assert.equal((await request()).response.status, 401);
    assert.equal((await request(ownerCookie)).response.status, 201);
    assert.equal((await request(ownerCookie)).response.status, 200);
    assert.equal((await queue(ownerCookie)).response.status, 403);
    assert.equal((await api(server, '/api/workspace', { cookie: ownerCookie })).response.status, 200, 'in-person review does not gate workspace access');
    const [pending] = (await queue(reviewerCookie)).data.submissions;
    assert.equal(pending.installerId, ownerId);
    assert.deepEqual(Object.keys(pending).sort(), ['contacts', 'installerEmail', 'installerId', 'installerName', 'status', 'submittedAt']);
    const result = { installerId: ownerId, decision: 'Verified', submittedAt: pending.submittedAt };
    assert.equal((await review(ownerCookie, result)).response.status, 403);
    assert.equal((await review(reviewerCookie, { ...result, installerId: reviewerId })).response.status, 403);
    assert.equal((await review(reviewerCookie, { ...result, reviewNote: 'Synthetic note' })).response.status, 400);
    assert.equal((await review(reviewerCookie, { ...result, submittedAt: 'stale request' })).response.status, 409);
    assert.equal((await review(reviewerCookie, { ...result, decision: 'Needs changes' })).response.status, 200);
    assert.equal((await getStatus()).data.kyc.status, 'Needs changes');
    assert.equal((await request(ownerCookie)).response.status, 201);
    const [renewed] = (await queue(reviewerCookie)).data.submissions;
    assert.equal((await review(reviewerCookie, result)).response.status, 409);
    const approved = await review(reviewerCookie, { ...result, submittedAt: renewed.submittedAt });
    assert.equal(approved.response.status, 200);
    assert.deepEqual((await getStatus()).data.kyc, { status: 'Verified', submittedAt: renewed.submittedAt, reviewedAt: approved.data.reviewedAt });
    assert.deepEqual((await queue(reviewerCookie)).data.submissions, []);
    assert.equal((await api(server, '/api/workspace', { cookie: ownerCookie })).response.status, 200);
    const profileChange = await api(server, '/api/account/profile', {
      method: 'PUT', cookie: ownerCookie, body: { ...owner.businessProfile, name: 'Updated Installer' }
    });
    assert.equal(profileChange.response.status, 409, 'a human-approved identity stays locked after verification');
    assert.equal((await api(server, '/api/workspace', { cookie: ownerCookie })).response.status, 200);
    assert.equal((await getStatus()).data.kyc.status, 'Verified');
    const newInstaller = await api(server, '/api/register', {
      method: 'POST', body: { name: 'New Manual Installer', email: 'new-manual@example.test', password: 'Synthetic-new-manual-password-15' }
    });
    assert.equal(newInstaller.response.status, 201);
    const newCookie = newInstaller.response.headers.get('set-cookie').split(';')[0];
    assert.equal((await api(server, '/api/workspace', { cookie: newCookie })).response.status, 403);
    assert.equal((await request(newCookie)).response.status, 409);
  });

  const server = await startServer(env, initialStore);
  t.after(() => stopServer(server));
  const signedIn = await api(server, '/api/login', {
    method: 'POST', body: { email: owner.email, password: 'Synthetic-account-password-15' }
  });
  assert.equal(signedIn.response.status, 200);
  assert.equal(signedIn.data.installer.identityVerificationRequired, false);
  assert.equal(signedIn.data.installer.workspaceAccessRequired, false);
  assert.ok(signedIn.data.installer.workspace);
  const newInstaller = await api(server, '/api/register', {
    method: 'POST', body: { name: 'New Synthetic Installer', email: 'new-owner@example.test', password: 'Synthetic-new-account-password-15' }
  });
  assert.equal(newInstaller.response.status, 201);
  assert.equal(newInstaller.data.installer.identityVerificationRequired, false);
  assert.equal(newInstaller.data.installer.workspaceAccessRequired, true);
  const newCookie = newInstaller.response.headers.get('set-cookie').split(';')[0];
  assert.equal((await api(server, '/api/workspace', { cookie: newCookie })).data.code, 'workspace_identity_required');
  const self = await api(server, '/api/me', { cookie: ownerCookie });
  assert.equal(self.data.identityVerificationRequired, false);
  assert.equal(self.data.workspaceAccessRequired, false);
  assert.equal((await api(server, '/api/account/verification', { cookie: ownerCookie })).response.status, 200);
  assert.equal((await api(server, '/api/workspace', { cookie: ownerCookie })).response.status, 200, 'verified email and phone are sufficient for workspace access');
  const status = await api(server, '/api/account/kyc', { cookie: ownerCookie });
  assert.equal(status.data.privacyUrl, initialStore.config.public_business.privacyUrl);
  assert.equal(status.data.submissionEnabled, true);
  assert.equal((await api(server, '/api/account/kyc', { method: 'POST', cookie: reviewerCookie, body: upload })).response.status, 403);
  const submitted = await api(server, '/api/account/kyc', { method: 'POST', cookie: ownerCookie, body: upload });
  assert.equal(submitted.response.status, 201);
  assert.equal(submitted.data.kyc.status, 'Pending verification');
  assert.equal(Date.parse(submitted.data.kyc.expiresAt) - Date.parse(submitted.data.kyc.submittedAt), 730 * 24 * 60 * 60 * 1000);
  assert.equal((await api(server, '/api/workspace', { cookie: ownerCookie })).response.status, 200, 'pending optional ID review does not block workspace access');
  assert.equal((await api(server, '/api/admin/kyc', { cookie: ownerCookie })).response.status, 403);
  assert.equal((await api(server, '/api/me', { cookie: reviewerCookie })).data.identityReviewer, true);
  assert.equal((await api(server, '/api/admin/kyc', { cookie: reviewerCookie })).response.status, 200);
  assert.equal((await api(server, '/api/workspace', { cookie: reviewerCookie })).data.code, 'workspace_identity_required');
  const review = await api(server, '/api/admin/kyc/review', { method: 'POST', cookie: reviewerCookie, body: { installerId: ownerId, decision: 'Verified' } });
  assert.equal(review.response.status, 200);
  assert.equal((await api(server, '/api/account/kyc', { cookie: ownerCookie })).data.kyc.status, 'Verified');
  assert.equal((await api(server, '/api/me', { cookie: ownerCookie })).data.identityVerificationRequired, false);
  assert.equal((await api(server, '/api/workspace', { cookie: ownerCookie })).response.status, 200);
});

test('government ID upload is refused when encryption key is not configured', async t => {
  const server = await startServer();
  t.after(() => stopServer(server));
  const registered = await api(server, '/api/register', { method: 'POST', body: { name: 'No Key Installer', email: 'nokey@example.test', password: 'Nokey-password-12345' } });
  const cookie = registered.response.headers.get('set-cookie').split(';')[0];
  const front = { name: 'identity.pdf', type: 'application/pdf', data: Buffer.from('%PDF-1.4\n%%EOF').toString('base64') };
  const result = await api(server, '/api/account/kyc', { method: 'POST', cookie, body: { documentType: 'National ID (NIN)', consent: true, front } });
  assert.equal(result.response.status, 503);
  assert.match(result.data.error, /encrypted server storage/);
});

test('production government ID endpoints stay hidden before the retention gate is completed', async t => {
  const key = crypto.randomBytes(32).toString('base64');
  const server = await startServer({ NODE_ENV: 'production', STORAGE_BACKEND: 'file', PUBLIC_ORIGIN: 'https://sunwise.example', DATA_ENCRYPTION_KEY: key });
  t.after(() => stopServer(server));
  const registered = await api(server, '/api/register', { method: 'POST', body: { name: 'Retention Installer', email: 'retention@example.test', password: 'Retention-password-12345' } });
  const cookie = registered.response.headers.get('set-cookie').split(';')[0];
  const front = { name: 'identity.pdf', type: 'application/pdf', data: Buffer.from('%PDF-1.4\n%%EOF').toString('base64') };
  const result = await api(server, '/api/account/kyc', { method: 'POST', cookie, body: { documentType: 'National ID (NIN)', consent: true, front } });
  assert.equal(result.response.status, 404);
});

test('production reviewer endpoints remain hidden until KYC intake is enabled', async t => {
  const key = crypto.randomBytes(32).toString('base64');
  const server = await startServer({ NODE_ENV: 'production', STORAGE_BACKEND: 'file', PUBLIC_ORIGIN: 'https://sunwise.example', DATA_ENCRYPTION_KEY: key, KYC_RETENTION_DAYS: '730', KYC_REVIEWER_EMAIL: 'reviewer@example.test' });
  t.after(() => stopServer(server));
  const registered = await api(server, '/api/register', { method: 'POST', body: { name: 'Email Reviewer', email: 'reviewer@example.test', password: 'Reviewer-password-12345' } });
  const cookie = registered.response.headers.get('set-cookie').split(';')[0];
  const status = await api(server, '/api/account/kyc', { cookie });
  assert.equal(status.response.status, 404);
  const queue = await api(server, '/api/admin/kyc', { cookie });
  assert.equal(queue.response.status, 404);
  const front = { name: 'identity.pdf', type: 'application/pdf', data: Buffer.from('%PDF-1.4\n%%EOF').toString('base64') };
  const submit = await api(server, '/api/account/kyc', { method: 'POST', cookie, body: { documentType: 'National ID (NIN)', consent: true, front } });
  assert.equal(submit.response.status, 404);
});

test('designated KYC reviewer alone can inspect documents and record human decisions', async t => {
  const key = crypto.randomBytes(32).toString('base64');
  const server = await startServer({ DATA_ENCRYPTION_KEY: key, KYC_RETENTION_DAYS: '730', KYC_REVIEWER_EMAIL: 'reviewer@example.test' });
  t.after(() => stopServer(server));
  const create = async (name, email) => {
    const result = await api(server, '/api/register', { method: 'POST', body: { name, email, password: 'Kyc-review-password-123' } });
    assert.equal(result.response.status, 201);
    return result.response.headers.get('set-cookie').split(';')[0];
  };
  const ownerCookie = await create('Applicant', 'applicant@example.test');
  const reviewerCookie = await create('Designated Reviewer', 'reviewer@example.test');
  const otherCookie = await create('Other Installer', 'other@example.test');
  assert.equal((await api(server, '/api/account/kyc', { cookie: ownerCookie })).data.submissionEnabled, true);
  assert.equal((await api(server, '/api/account/kyc', { cookie: reviewerCookie })).data.submissionEnabled, false, 'the review account must not submit its own ID');
  const frontBytes = Buffer.from('%PDF-1.4\nreview-queue-private-document\n%%EOF', 'utf8');
  const front = { name: 'identity.pdf', type: 'application/pdf', data: frontBytes.toString('base64') };
  let result = await api(server, '/api/account/kyc', { method: 'POST', cookie: ownerCookie, body: { documentType: 'National ID (NIN)', consent: true, front } });
  assert.equal(result.response.status, 201);
  assert.equal(result.data.kyc.expiresAt && Date.parse(result.data.kyc.expiresAt) - Date.parse(result.data.kyc.submittedAt), 730 * 24 * 60 * 60 * 1000);
  result = await api(server, '/api/admin/kyc', { cookie: otherCookie });
  assert.equal(result.response.status, 403, 'non-reviewer must not access the queue');
  result = await api(server, '/api/admin/kyc', { cookie: reviewerCookie });
  assert.equal(result.response.status, 200);
  const submission = result.data.submissions.find(item => item.installerEmail === 'applicant@example.test');
  assert.ok(submission);
  assert.equal(submission.contacts.emailVerified, false);
  assert.equal(submission.contacts.phoneVerified, false);
  assert.equal(submission.contacts.profileComplete, false);
  assert.equal(submission.contacts.canSubmitKyc, false);
  const reviewUi = fs.readFileSync(path.join(root, 'workspace-features.js'), 'utf8');
  assert.match(reviewUi, /Installer details still need verification/);
  assert.match(reviewUi, /value="Verified"\$\{canVerify \? '' : ' disabled'\}/);
  assert.match(reviewUi, /class="kyc-review-form"/);
  assert.match(fs.readFileSync(path.join(root, 'styles.css'), 'utf8'), /\.kyc-review-form\{display:grid;grid-template-columns/);
  result = await api(server, `/api/admin/kyc/document?installerId=${encodeURIComponent(submission.installerId)}&slot=front`, { cookie: otherCookie });
  assert.equal(result.response.status, 403, 'non-reviewer cannot download a document');
  const document = await fetch(`${server.origin}/api/admin/kyc/document?installerId=${encodeURIComponent(submission.installerId)}&slot=front`, { headers: { Cookie: reviewerCookie } });
  assert.equal(document.status, 200);
  assert.equal(document.headers.get('cache-control'), 'private, no-store');
  assert.deepEqual(Buffer.from(await document.arrayBuffer()), frontBytes);
  result = await api(server, '/api/admin/kyc/review', { method: 'POST', cookie: reviewerCookie, body: { installerId: submission.installerId, decision: 'Needs changes' } });
  assert.equal(result.response.status, 400, 'requesting changes requires an explanation');
  result = await api(server, '/api/admin/kyc/review', { method: 'POST', cookie: reviewerCookie, body: { installerId: submission.installerId, decision: 'Needs changes', reviewNote: 'Please upload a clear photo.' } });
  assert.equal(result.response.status, 200);
  const ownerStatus = await api(server, '/api/account/kyc', { cookie: ownerCookie });
  assert.equal(ownerStatus.data.kyc.status, 'Needs changes');
  assert.equal(ownerStatus.data.kyc.reviewNote, 'Please upload a clear photo.');
  result = await api(server, '/api/admin/kyc/review', { method: 'POST', cookie: reviewerCookie, body: { installerId: submission.installerId, decision: 'Verified' } });
  assert.equal(result.response.status, 200);
  assert.equal((await api(server, '/api/account/kyc', { cookie: ownerCookie })).data.kyc.status, 'Verified');
  const reviewerSelf = await api(server, '/api/account/kyc', { method: 'POST', cookie: reviewerCookie, body: { documentType: 'National ID (NIN)', consent: true, front } });
  assert.equal(reviewerSelf.response.status, 403, 'the designated review account cannot submit its own ID');
  result = await api(server, '/api/admin/kyc/review', { method: 'POST', cookie: reviewerCookie, body: { installerId: (await api(server, '/api/me', { cookie: reviewerCookie })).data.id, decision: 'Verified' } });
  assert.equal(result.response.status, 403, 'the reviewer cannot review their own account');
});

test('plain workspace migration creates a separate authenticated encrypted copy', () => {
  const temporaryRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'sunwise-migration-'));
  try {
    const source = path.join(temporaryRoot, 'store.json');
    const destination = path.join(temporaryRoot, 'encrypted.json');
    const key = crypto.randomBytes(32).toString('base64');
    const fixture = { installers: [{ email: 'private@example.test' }], sessions: [] };
    fs.writeFileSync(source, JSON.stringify(fixture));
    execFileSync(process.execPath, [path.join(root, 'encrypt-store.js'), source, destination], {
      env: { ...process.env, DATA_ENCRYPTION_KEY: key },
      stdio: 'pipe'
    });
    const encrypted = fs.readFileSync(destination, 'utf8');
    assert.match(encrypted, /sunwise-aes-256-gcm-v1/);
    assert.doesNotMatch(encrypted, /private@example\.test/);
    assert.deepEqual(decodeStore(encrypted, Buffer.from(key, 'base64'), { requireEncryption: true }), fixture);
    assert.equal(fs.readFileSync(source, 'utf8'), JSON.stringify(fixture), 'leave the plain source untouched');
    const restoredDir = path.join(temporaryRoot, 'restored-data');
    execFileSync(process.execPath, [path.join(root, 'restore-store.js'), destination, restoredDir], {
      env: { ...process.env, DATA_ENCRYPTION_KEY: key },
      stdio: 'pipe'
    });
    const restored = fs.readFileSync(path.join(restoredDir, 'store.json'), 'utf8');
    assert.deepEqual(decodeStore(restored, Buffer.from(key, 'base64'), { requireEncryption: true }), fixture);
    assert.throws(() => execFileSync(process.execPath, [path.join(root, 'restore-store.js'), destination, restoredDir], {
      env: { ...process.env, DATA_ENCRYPTION_KEY: key },
      stdio: 'pipe'
    }), 'refuse to overwrite a non-empty restore directory');
    assert.throws(() => execFileSync(process.execPath, [path.join(root, 'encrypt-store.js'), source, destination], {
      env: { ...process.env, DATA_ENCRYPTION_KEY: key },
      stdio: 'pipe'
    }));
  } finally {
    fs.rmSync(temporaryRoot, { recursive: true, force: true });
  }
});

test('production requires the encryption key and rejects an incorrect one', () => {
  const temporaryRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'sunwise-key-check-'));
  try {
    const dataDir = path.join(temporaryRoot, 'data');
    fs.mkdirSync(dataDir);
    const key = crypto.randomBytes(32);
    fs.writeFileSync(path.join(dataDir, 'store.json'), encodeStore({ installers: [], sessions: [] }, key));
    const common = {
      ...process.env,
      NODE_ENV: 'production',
      STORAGE_BACKEND: 'file',
      HOST: '127.0.0.1',
      PORT: '4178',
      PUBLIC_ORIGIN: 'https://sunwise.example',
      DATA_DIR: dataDir
    };
    const missingKey = spawnSync(process.execPath, [path.join(root, 'server.js')], {
      env: { ...common, DATA_ENCRYPTION_KEY: '' }, encoding: 'utf8', timeout: 15000
    });
    assert.notEqual(missingKey.status, 0);
    assert.match(missingKey.stderr, /DATA_ENCRYPTION_KEY/);

    const wrongKey = spawnSync(process.execPath, [path.join(root, 'server.js')], {
      env: { ...common, DATA_ENCRYPTION_KEY: crypto.randomBytes(32).toString('base64') },
      encoding: 'utf8', timeout: 15000
    });
    assert.notEqual(wrongKey.status, 0);
    assert.match(wrongKey.stderr, /Could not read workspace data/);

    const invalidOrigin = spawnSync(process.execPath, [path.join(root, 'server.js')], {
      env: { ...common, PUBLIC_ORIGIN: 'https://sunwise.example/untrusted-path', DATA_ENCRYPTION_KEY: key.toString('base64') },
      encoding: 'utf8', timeout: 15000
    });
    assert.notEqual(invalidOrigin.status, 0);
    assert.match(invalidOrigin.stderr, /PUBLIC_ORIGIN must be an HTTPS origin/);

    const defaultProduction = { ...common, DATA_ENCRYPTION_KEY: key.toString('base64') };
    delete defaultProduction.STORAGE_BACKEND;
    delete defaultProduction.DATA_DIR;
    delete defaultProduction.DATABASE_URL;
    const missingDatabase = spawnSync(process.execPath, [path.join(root, 'server.js')], {
      env: defaultProduction, encoding: 'utf8', timeout: 15000
    });
    assert.notEqual(missingDatabase.status, 0);
    assert.match(missingDatabase.stderr, /PostgreSQL storage requires DATABASE_URL/);
  } finally {
    fs.rmSync(temporaryRoot, { recursive: true, force: true });
  }
});

test('PostgreSQL storage is encrypted and serializes writers across server instances', async t => {
  const databaseUrl = process.env.TEST_POSTGRES_URL;
  if (!databaseUrl) {
    assert.notEqual(process.env.REQUIRE_TEST_POSTGRES, 'true', 'CI requires TEST_POSTGRES_URL so PostgreSQL integration cannot silently skip.');
    return t.skip('Set TEST_POSTGRES_URL to run PostgreSQL integration checks.');
  }

  const { Pool } = require('pg');
  const admin = new Pool({ connectionString: databaseUrl });
  const schema = `sunwise_smoke_${crypto.randomUUID().replaceAll('-', '')}`;
  const migrationSchema = `${schema}_migration`;
  const servers = [];
  t.after(async () => {
    for (const server of servers) await stopServer(server);
    await admin.query(`DROP SCHEMA IF EXISTS "${schema}" CASCADE`);
    await admin.query(`DROP SCHEMA IF EXISTS "${migrationSchema}" CASCADE`);
    await admin.end();
  });

  const migrationRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'sunwise-pg-migration-'));
  t.after(() => fs.rmSync(migrationRoot, { recursive: true, force: true }));
  const sourceStore = path.join(migrationRoot, 'store.json');
  const encryptionKey = crypto.randomBytes(32).toString('base64');
  const fixture = { installers: [{ id: 'migrated', email: 'migrated@example.test' }], sessions: [] };
  fs.writeFileSync(sourceStore, JSON.stringify(fixture));
  const migrationEnv = {
    ...process.env,
    NODE_ENV: 'test',
    DATABASE_URL: databaseUrl,
    DATABASE_SCHEMA: migrationSchema,
    DATA_ENCRYPTION_KEY: encryptionKey
  };
  execFileSync(process.execPath, [path.join(root, 'migrate-to-postgres.js'), sourceStore], { env: migrationEnv, stdio: 'pipe' });
  const migratedPayload = await admin.query(`SELECT payload FROM "${migrationSchema}"."sunwise_workspace_state" WHERE id = 1`);
  assert.equal(migratedPayload.rows.length, 1);
  assert.doesNotMatch(migratedPayload.rows[0].payload, /migrated@example\.test/);
  assert.deepEqual(decodeStore(migratedPayload.rows[0].payload, Buffer.from(encryptionKey, 'base64'), { requireEncryption: true }), fixture);
  assert.throws(() => execFileSync(process.execPath, [path.join(root, 'migrate-to-postgres.js'), sourceStore], { env: migrationEnv, stdio: 'pipe' }));
  assert.equal(fs.readFileSync(sourceStore, 'utf8'), JSON.stringify(fixture), 'migration must leave the source store intact');

  const rotatedKey = crypto.randomBytes(32).toString('base64');
  const rotationEnv = {
    ...migrationEnv,
    OLD_DATA_ENCRYPTION_KEY: encryptionKey,
    DATA_ENCRYPTION_KEY: rotatedKey
  };
  execFileSync(process.execPath, [path.join(root, 'rotate-postgres-key.js')], { env: rotationEnv, stdio: 'pipe' });
  const rotatedPayload = await admin.query(`SELECT payload FROM "${migrationSchema}"."sunwise_workspace_state" WHERE id = 1`);
  assert.deepEqual(decodeStore(rotatedPayload.rows[0].payload, Buffer.from(rotatedKey, 'base64'), { requireEncryption: true }), fixture);
  assert.throws(() => decodeStore(rotatedPayload.rows[0].payload, Buffer.from(encryptionKey, 'base64'), { requireEncryption: true }));
  assert.equal(fs.readFileSync(sourceStore, 'utf8'), JSON.stringify(fixture), 'key rotation must not alter the migration source');
  const rotatedRuntime = await startServer({
    STORAGE_BACKEND: 'postgres',
    DATABASE_URL: databaseUrl,
    DATABASE_SCHEMA: migrationSchema,
    DATA_ENCRYPTION_KEY: rotatedKey
  });
  servers.push(rotatedRuntime);
  assert.equal((await fetch(`${rotatedRuntime.base}/healthz`)).status, 200, 'the app must read the rotated database with the replacement key');

  await admin.query(`CREATE SCHEMA "${schema}"`);
  const env = {
    STORAGE_BACKEND: 'postgres',
    DATABASE_URL: databaseUrl,
    DATABASE_SCHEMA: schema,
    DATA_ENCRYPTION_KEY: encryptionKey
  };
  servers.push(await startServer(env));
  servers.push(await startServer(env));
  const primary = servers[1];
  const secondary = servers[2];

  const registered = await api(primary, '/api/register', {
    method: 'POST',
    body: { name: 'Database Installer', email: 'database@example.test', password: 'Database-password-123' }
  });
  assert.equal(registered.response.status, 201);
  const cookie = registered.response.headers.get('set-cookie').split(';')[0];
  const sessionToken = cookie.slice('sunwise_session='.length);
  const sessionHash = crypto.createHash('sha256').update(sessionToken).digest('hex');
  const registeredRow = await admin.query(`SELECT payload FROM "${schema}"."sunwise_workspace_state" WHERE id = 1`);
  const registeredState = decodeStore(registeredRow.rows[0].payload, Buffer.from(encryptionKey, 'base64'), { requireEncryption: true });
  assert.ok(registeredState.sessions.some(session => session.hash === sessionHash), 'registration should persist the session in the configured PostgreSQL schema');
  const first = await api(primary, '/api/workspace', {
    method: 'PUT', cookie,
    body: {
      baseVersion: 1,
      workspace: { projects: [{ id: 'pg-project', name: 'PostgreSQL Project' }], catalog: [], invoices: [] }
    }
  });
  assert.equal(first.response.status, 200);
  const persisted = await admin.query(`SELECT payload FROM "${schema}"."sunwise_workspace_state" WHERE id = 1`);
  const persistedState = decodeStore(persisted.rows[0].payload, Buffer.from(encryptionKey, 'base64'), { requireEncryption: true });
  assert.ok(persistedState.sessions.some(session => session.hash === sessionHash && session.expires > Date.now()), `workspace save should retain the registered session (count=${persistedState.sessions.length}, matchingHash=${persistedState.sessions.some(session => session.hash === sessionHash)})`);
  assert.equal(persistedState.installers[0].workspace.projects[0].id, 'pg-project', 'the saved database row should retain the workspace update');
  const shared = await api(secondary, '/api/workspace', { cookie });
  assert.equal(shared.response.status, 200, `second app instance should accept the shared session: ${JSON.stringify(shared.data)}`);
  assert.equal(shared.data.version, 2);

  const conflicts = await Promise.all([
    api(primary, '/api/workspace', {
      method: 'PUT', cookie,
      body: { baseVersion: 2, workspace: { projects: [{ id: 'writer-a', name: 'Writer A' }], catalog: [], invoices: [] } }
    }),
    api(secondary, '/api/workspace', {
      method: 'PUT', cookie,
      body: { baseVersion: 2, workspace: { projects: [{ id: 'writer-b', name: 'Writer B' }], catalog: [], invoices: [] } }
    })
  ]);
  assert.deepEqual(conflicts.map(item => item.response.status).sort(), [200, 409]);

  const finalState = await api(secondary, '/api/workspace', { cookie });
  assert.equal(finalState.data.version, 3);
  assert.ok(['writer-a', 'writer-b'].includes(finalState.data.workspace.projects[0].id));

  const stored = await admin.query(`SELECT payload FROM "${schema}"."sunwise_workspace_state" WHERE id = 1`);
  assert.equal(stored.rows.length, 1);
  assert.match(stored.rows[0].payload, /sunwise-aes-256-gcm-v1/);
  assert.doesNotMatch(stored.rows[0].payload, /database@example\.test/);
  const decoded = decodeStore(stored.rows[0].payload, Buffer.from(encryptionKey, 'base64'), { requireEncryption: true });
  assert.equal(decoded.installers[0].email, 'database@example.test');
});

test('installer, customer, invoice, security, and production smoke flows', async t => {
  const dev = await startServer();
  t.after(() => stopServer(dev));

  const landing = await fetch(`${dev.base}/`);
  assert.equal(landing.status, 200);
  const head = await fetch(`${dev.base}/`, { method: 'HEAD' });
  assert.equal(head.status, 200);
  assert.equal(await head.text(), '', 'HEAD requests must not receive an asset body');
  const unsupportedStaticMethod = await fetch(`${dev.base}/styles.css`, { method: 'POST' });
  assert.equal(unsupportedStaticMethod.status, 405);
  assert.match(unsupportedStaticMethod.headers.get('allow'), /GET, HEAD/);
  for (const path of ['/workspace', '/index.html', '/landing.html', '/landing.js', '/styles.css', '/payment-match.css', '/app.js', '/payment-match.js', '/sizing-core.js', '/catalog-specs.js', '/quote-review.js', '/startup.js', '/dashboard-greeting.js', '/catalog-restore.js', '/manifest.webmanifest', '/sunwise-icon.svg', '/service-worker.js', '/robots.txt']) {
    assert.equal((await fetch(`${dev.base}${path}`)).status, 200, `Linked app resource ${path} must resolve`);
  }
  const health = await fetch(`${dev.base}/healthz`);
  assert.equal(health.status, 200);
  assert.equal((await health.json()).status, 'ok');
  const workspacePage = await fetch(`${dev.base}/workspace`);
  assert.equal(workspacePage.status, 200);
  assert.match(workspacePage.headers.get('x-robots-tag'), /noindex/);
  assert.match(await workspacePage.text(), /class="brand" href="\/workspace"/);
  assert.equal((await fetch(`${dev.base}/dashboard-greeting.js`)).status, 200);
  assert.equal((await fetch(`${dev.base}/data/store.json`)).status, 404);

  const compressed = await rawGet(`${dev.base}/app.js`, { 'Accept-Encoding': 'gzip' });
  assert.equal(compressed.response.statusCode, 200);
  assert.equal(compressed.response.headers['content-encoding'], 'gzip');
  assert.equal(compressed.response.headers.vary, 'Accept-Encoding');
  const decoded = await gunzip(compressed.body);
  assert.ok(decoded.length > 200_000);
  assert.ok(compressed.body.length < decoded.length * 0.4);

  let result = await api(dev, '/api/logout', { method: 'POST', body: {}, origin: 'https://attacker.example' });
  assert.equal(result.response.status, 403, 'reject cross-origin state changes');

  result = await api(dev, '/api/register', {
    method: 'POST',
    body: { name: 'Smoke Installer', email: 'installer@example.test', password: 'Test-password-123' }
  });
  assert.equal(result.response.status, 201);
  const cookie = result.response.headers.get('set-cookie').split(';')[0];
  assert.match(cookie, /^sunwise_session=/);
  assert.ok(fs.readdirSync(path.join(dev.temporaryRoot, 'data')).some(file => /^store\.json\.\d{4}-\d{2}-\d{2}\.bak$/.test(file)));
  const newWorkspace = await api(dev, '/api/workspace', { cookie });
  assert.equal(newWorkspace.response.status, 200);
  assert.deepEqual(newWorkspace.data.workspace.customCategories, [], 'new accounts start with built-in categories available and no user-added categories');

  for (let attempt = 0; attempt < 7; attempt++) {
    result = await api(dev, '/api/register', { method: 'POST', body: { name: 'x' }, headers: { 'X-Forwarded-For': `203.0.113.${attempt + 1}` } });
    assert.equal(result.response.status, 400);
  }
  result = await api(dev, '/api/register', { method: 'POST', body: { name: 'Smoke Installer', email: 'another@example.test', password: 'Test-password-123' }, headers: { 'X-Forwarded-For': '192.0.2.250' } });
  assert.equal(result.response.status, 429, 'bound repeated account creation attempts from one IP');

  result = await api(dev, '/api/workspace', {
    method: 'PUT', cookie,
    body: { baseVersion: 1, workspace: { projects: [], catalog: [{ id: 'incomplete-panel', category: 'Solar panel', name: 'Panel 550 W', capacity: 550 }], invoices: [] } }
  });
  assert.equal(result.response.status, 422, 'the server rejects newly saved electrical inventory without its required datasheet specs');

  result = await api(dev, '/api/workspace', {
    method: 'PUT',
    cookie,
    body: {
      baseVersion: 1,
      workspace: {
        projects: [{ id: 'project-1', name: 'Smoke Solar', customer: 'Test Customer', city: 'Lagos', status: 'Quote ready', items: [{ catalogId: 'battery-1', label: 'Example Battery', qty: 1, price: 1000, cost: 700 }], appliances: [], design: { battery: 5 } }],
        catalog: [{ id: 'battery-1', category: 'Battery', brand: 'Example', name: 'Battery', price: 1000, cost: 700, warrantyYears: 8, technicalSpecs: { chemistry: 'lifepo4', moduleV: 48, moduleAh: 100, maxDischargeA: 100 } }],
        invoices: [{ id: 'invoice-1', projectId: 'project-1', stage: 'Deposit', amount: 1000, paid: 0, due: '2026-12-15', status: 'Unpaid', items: [{ catalogId: 'battery-1', label: 'Example Battery', qty: 1, price: 1000, cost: 700 }] }],
        customCategories: ['Monitoring']
      }
    }
  });
  assert.equal(result.response.status, 200);
  assert.equal(result.data.version, 2);
  const savedWorkspace = await api(dev, '/api/workspace', { cookie });
  assert.deepEqual(savedWorkspace.data.workspace.customCategories, ['Monitoring'], 'custom category names sync and persist in the account workspace');
  assert.equal(savedWorkspace.data.plan, 'free', 'new accounts use the Free plan unless provisioned otherwise');
  assert.equal(savedWorkspace.data.projectQuota.available, true, 'the API confirms the account plan before offering project creation');
  const atProjectLimit = {
    ...savedWorkspace.data.workspace,
    projects: [
      ...savedWorkspace.data.workspace.projects,
      { id: 'project-2', name: 'Second project', customer: 'Second customer', status: 'Quote ready', items: [], appliances: [] },
      { id: 'project-3', name: 'Third project', customer: 'Third customer', status: 'Quote ready', items: [], appliances: [] }
    ]
  };
  result = await api(dev, '/api/workspace', { method: 'PUT', cookie, body: { baseVersion: savedWorkspace.data.version, workspace: atProjectLimit } });
  assert.equal(result.response.status, 200, 'the Free plan allows three active projects');
  assert.equal(result.data.projectQuota.active, 3, 'successful saves return the refreshed active-project quota');
  let quotaState = await api(dev, '/api/workspace', { cookie });
  assert.equal(quotaState.data.projectQuota.active, 3);
  const overLimitWorkspace = {
    ...quotaState.data.workspace,
    projects: [...quotaState.data.workspace.projects, { id: 'project-4', name: 'Fourth project', customer: 'Fourth customer', status: 'Quote ready', items: [], appliances: [] }]
  };
  result = await api(dev, '/api/workspace', { method: 'PUT', cookie, body: { baseVersion: quotaState.data.version, workspace: overLimitWorkspace } });
  assert.equal(result.response.status, 402);
  assert.equal(result.data.code, 'plan_limit');
  assert.equal(result.data.projectLimit, 3);
  const afterRejectedProject = await api(dev, '/api/workspace', { cookie });
  assert.equal(afterRejectedProject.data.version, quotaState.data.version, 'a rejected project does not advance the saved workspace version');
  assert.equal(afterRejectedProject.data.workspace.projects.some(project => project.id === 'project-4'), false);
  afterRejectedProject.data.workspace.projects.find(project => project.id === 'project-3').status = 'Completed';
  result = await api(dev, '/api/workspace', { method: 'PUT', cookie, body: { baseVersion: afterRejectedProject.data.version, workspace: afterRejectedProject.data.workspace } });
  assert.equal(result.response.status, 200, 'an existing project can be completed at the plan limit');
  quotaState = await api(dev, '/api/workspace', { cookie });
  assert.equal(quotaState.data.projectQuota.active, 2);
  const freedSlotWorkspace = {
    ...quotaState.data.workspace,
    projects: [...quotaState.data.workspace.projects, { id: 'project-4', name: 'Fourth project', customer: 'Fourth customer', status: 'Quote ready', items: [], appliances: [] }]
  };
  result = await api(dev, '/api/workspace', { method: 'PUT', cookie, body: { baseVersion: quotaState.data.version, workspace: freedSlotWorkspace } });
  assert.equal(result.response.status, 200, 'a completed project frees a slot for another active project');

  const conflict = await api(dev, '/api/workspace', {
    method: 'PUT', cookie,
    body: { baseVersion: 1, workspace: { projects: [], catalog: [], invoices: [] } }
  });
  assert.equal(conflict.response.status, 409, 'reject a stale workspace write');

  result = await api(dev, '/api/projects/project-1/customer-link', { method: 'POST', cookie, body: {} });
  assert.equal(result.response.status, 200);
  const oldToken = result.data.token;
  assert.equal(new URL(result.data.url).pathname, `/customer/${oldToken}`);
  let customer = await api(dev, `/api/customer/${oldToken}`);
  assert.equal(customer.response.status, 200);
  assert.equal(customer.data.project.name, 'Smoke Solar');
  assert.equal(customer.data.project.items[0].price, 1000);
  assert.equal(customer.data.project.items[0].warrantyYears, 8);
  assert.equal(Object.hasOwn(customer.data.project.items[0], 'cost'), false, 'never expose installer purchase cost');
  assert.equal(Object.hasOwn(customer.data.invoices[0].items[0], 'cost'), false, 'strip private cost from invoice snapshots');

  let workspaceBeforeEmptyQuote = await api(dev, '/api/workspace', { cookie });
  const acceptedItems = workspaceBeforeEmptyQuote.data.workspace.projects[0].items;
  workspaceBeforeEmptyQuote.data.workspace.projects[0].items = [];
  result = await api(dev, '/api/workspace', {
    method: 'PUT', cookie,
    body: { baseVersion: workspaceBeforeEmptyQuote.data.version, workspace: workspaceBeforeEmptyQuote.data.workspace }
  });
  assert.equal(result.response.status, 200);
  result = await api(dev, `/api/customer/${oldToken}/accept`, { method: 'POST', body: {} });
  assert.equal(result.response.status, 409, 'a zero-value quote must not be accepted');
  assert.match(result.data.error, /add priced components/i);
  customer = await api(dev, `/api/customer/${oldToken}`);
  assert.equal(customer.data.project.status, 'Quote ready', 'blocked acceptance must not advance the project');

  workspaceBeforeEmptyQuote = await api(dev, '/api/workspace', { cookie });
  workspaceBeforeEmptyQuote.data.workspace.projects[0].items = acceptedItems;
  result = await api(dev, '/api/workspace', {
    method: 'PUT', cookie,
    body: { baseVersion: workspaceBeforeEmptyQuote.data.version, workspace: workspaceBeforeEmptyQuote.data.workspace }
  });
  assert.equal(result.response.status, 200);

  result = await api(dev, '/api/projects/project-1/quote-review', {
    method: 'POST', cookie, body: { baseVersion: result.data.version }
  });
  assert.equal(result.response.status, 200);
  result = await api(dev, `/api/customer/${oldToken}/accept`, { method: 'POST', body: {} });
  assert.equal(result.response.status, 200);
  assert.equal(result.data.status, 'Customer accepted');

  result = await api(dev, `/api/customer/${oldToken}/messages`, { method: 'POST', body: { message: 'Test customer message' } });
  assert.equal(result.response.status, 200);
  result = await api(dev, `/api/customer/${oldToken}/payment-notices`, {
    method: 'POST', body: { invoiceId: 'invoice-1', amount: 250, reference: 'TRANSFER-001' }
  });
  assert.equal(result.response.status, 200);

  let saved = await api(dev, '/api/workspace', { cookie });
  assert.equal(saved.data.workspace.projects[0].customerMessages.at(-1).from, 'Customer');
  assert.equal(saved.data.workspace.invoices[0].paymentNotices[0].reference, 'TRANSFER-001');
  const workspace = saved.data.workspace;
  workspace.projects[0].installationProgress = { stage: 'Installation scheduled', scheduledDate: '2026-12-20', note: 'Materials ready' };
  workspace.invoices[0].paid = 250;
  workspace.invoices[0].status = 'Part paid';
  workspace.invoices[0].pendingRevision = { revision: 2, stage: 'Balance', amount: 1200, due: '2026-12-30', status: 'Awaiting customer', items: [] };
  result = await api(dev, '/api/workspace', {
    method: 'PUT', cookie,
    body: { baseVersion: saved.data.version, workspace }
  });
  assert.equal(result.response.status, 200);

  customer = await api(dev, `/api/customer/${oldToken}`);
  assert.equal(customer.data.project.installationProgress.stage, 'Installation scheduled');
  assert.equal(customer.data.invoices[0].paid, 250);
  assert.equal(customer.data.invoices[0].status, 'Part paid');
  assert.equal(customer.data.invoices[0].pendingRevision.amount, 1200);

  result = await api(dev, `/api/customer/${oldToken}/accept-invoice`, { method: 'POST', body: { invoiceId: 'invoice-1' } });
  assert.equal(result.response.status, 200);
  customer = await api(dev, `/api/customer/${oldToken}`);
  assert.equal(customer.data.invoices.length, 1);
  assert.equal(customer.data.invoices[0].id, 'invoice-1-R2');
  assert.equal(customer.data.invoices[0].paid, 250);

  result = await api(dev, '/api/projects/project-1/customer-link', { method: 'POST', cookie, body: {} });
  const newToken = result.data.token;
  assert.equal((await api(dev, `/api/customer/${oldToken}`)).response.status, 404, 'rotate the old bearer link');
  assert.equal((await api(dev, `/api/customer/${newToken}`)).response.status, 200);
  result = await api(dev, `/api/projects/project-1/customer-link/revoke`, { method: 'POST', cookie, body: {} });
  assert.equal(result.response.status, 200);
  assert.equal((await api(dev, `/api/customer/${newToken}`)).response.status, 404);

  result = await api(dev, '/api/logout', { method: 'POST', cookie, body: {} });
  assert.equal(result.response.status, 200);
  assert.equal((await api(dev, '/api/workspace', { cookie })).response.status, 401);

  for (let attempt = 0; attempt < 5; attempt++) {
    result = await api(dev, '/api/login', {
      method: 'POST',
      body: { email: 'installer@example.test', password: 'Incorrect-password' }
    });
    assert.equal(result.response.status, 401);
  }
  result = await api(dev, '/api/login', {
    method: 'POST',
    body: { email: 'installer@example.test', password: 'Incorrect-password' }
  });
  assert.equal(result.response.status, 429, 'lock repeated password failures after five attempts');

  fs.writeFileSync(path.join(dev.temporaryRoot, 'data', 'store.json'), '{corrupt');
  assert.equal((await fetch(`${dev.base}/healthz`)).status, 503, 'report invalid persisted data as unavailable');

  const productionKey = crypto.randomBytes(32).toString('base64');
  const verifiedId = crypto.randomUUID(), verifiedSessionToken = crypto.randomBytes(32).toString('base64url');
  const verifiedAt = new Date().toISOString();
  const verifiedInstaller = {
    id: verifiedId, name: 'Verified Production Installer', email: 'verified-prod@example.test',
    ...await require('./server/security').createPasswordCredential('Verified-production-password-123'),
    workspace: { projects: [], catalog: [], invoices: [], customCategories: [] }, version: 1,
    businessProfile: { phone: '+2348000000999', businessName: 'Verified Production Solar', address: 'Test address' },
    contactVerification: {
      email: { address: 'verified-prod@example.test', verifiedAt },
      phone: { number: '+2348000000999', verifiedAt }
    }
  };
  const verifiedSession = {
    hash: crypto.createHash('sha256').update(verifiedSessionToken).digest('hex'),
    installerId: verifiedId, expires: Date.now() + 60 * 60 * 1000
  };
  const prod = await startServer({ NODE_ENV: 'production', STORAGE_BACKEND: 'file', PUBLIC_ORIGIN: 'https://sunwise.example', DATA_ENCRYPTION_KEY: productionKey }, {
    installers: [verifiedInstaller], sessions: [verifiedSession]
  });
  t.after(() => stopServer(prod));
  const productionHome = await fetch(`${prod.base}/`);
  assert.equal(productionHome.status, 200);
  const productionHtml = await productionHome.text();
  assert.match(productionHtml, /rel="canonical" href="https:\/\/sunwise\.example\/"/);
  assert.match(productionHtml, /property="og:url" content="https:\/\/sunwise\.example\/"/);
  assert.match(productionHome.headers.get('strict-transport-security'), /max-age=/);
  const sitemap = await fetch(`${prod.base}/sitemap.xml`);
  assert.equal(sitemap.status, 200);
  const sitemapXml = await sitemap.text();
  assert.match(sitemapXml, /<loc>https:\/\/sunwise\.example\/<\/loc>/);
  assert.match(sitemapXml, /<loc>https:\/\/sunwise\.example\/installer-guide<\/loc>/);
  assert.doesNotMatch(sitemapXml, /\/customer\/|\/workspace/);
  const guide = await fetch(`${prod.base}/installer-guide`);
  assert.equal(guide.status, 200);
  const guideHtml = await guide.text();
  assert.match(guideHtml, /rel="canonical" href="https:\/\/sunwise\.example\/installer-guide"/);
  assert.match(guideHtml, /href="\/workspace\?mode=register"/);
  assert.match((await fetch(`${prod.base}/index.html`)).headers.get('x-robots-tag'), /noindex/);
  const robots = await fetch(`${prod.base}/robots.txt`);
  assert.match(await robots.text(), /Sitemap: https:\/\/sunwise\.example\/sitemap\.xml/);
  const scriptPolicy = productionHome.headers.get('content-security-policy').match(/script-src[^;]+/)[0];
  assert.doesNotMatch(scriptPolicy, /unsafe-inline/);
  result = await api(prod, '/api/logout', { method: 'POST', body: {}, origin: 'https://attacker.example' });
  assert.equal(result.response.status, 403, 'production rejects cross-origin writes');

  result = await api(prod, '/api/register', {
    method: 'POST',
    origin: 'https://sunwise.example',
    body: { name: 'Production Test', email: 'prod@example.test', password: 'Test-password-123' }
  });
  assert.equal(result.response.status, 201);
  const prodCookie = result.response.headers.get('set-cookie');
  assert.match(prodCookie, /; Secure/);
  const encryptedStore = fs.readFileSync(path.join(prod.temporaryRoot, 'data', 'store.json'), 'utf8');
  assert.match(encryptedStore, /sunwise-aes-256-gcm-v1/);
  assert.doesNotMatch(encryptedStore, /prod@example\.test/);
  const productionBackups = fs.readdirSync(path.join(prod.temporaryRoot, 'data')).filter(file => file.endsWith('.bak'));
  assert.ok(productionBackups.length > 0);
  for (const backup of productionBackups) {
    const contents = fs.readFileSync(path.join(prod.temporaryRoot, 'data', backup), 'utf8');
    assert.match(contents, /sunwise-aes-256-gcm-v1/);
    assert.doesNotMatch(contents, /prod@example\.test/);
  }
  const prodSession = 'sunwise_session=' + verifiedSessionToken;
  result = await api(prod, '/api/workspace', { cookie: prodCookie.split(';')[0] });
  assert.equal(result.response.status, 403, 'a newly registered production account cannot access the workspace before verifying its contacts');
  result = await api(prod, '/api/workspace', {
    method: 'PUT', cookie: prodSession, origin: 'https://sunwise.example',
    body: { baseVersion: 1, workspace: { projects: [{ id: 'prod-1', name: 'Public link', status: 'Quote ready', items: [], appliances: [], design: {} }], catalog: [], invoices: [] } }
  });
  assert.equal(result.response.status, 200);
  result = await api(prod, '/api/projects/prod-1/customer-link', { method: 'POST', cookie: prodSession, body: {}, origin: 'https://sunwise.example' });
  assert.equal(new URL(result.data.url).origin, 'https://sunwise.example');
  const privateCustomerPage = await fetch(`${prod.base}/customer/${result.data.token}`);
  assert.match(privateCustomerPage.headers.get('cache-control'), /no-store/);
  assert.match(privateCustomerPage.headers.get('x-robots-tag'), /noindex/);
});


test('inventory terminology is consistent while installation-stage API values stay compatible', () => {
  const app = fs.readFileSync(path.join(root, 'app.js'), 'utf8');
  const workspace = fs.readFileSync(path.join(root, 'workspace-features.js'), 'utf8');
  const index = fs.readFileSync(path.join(root, 'index.html'), 'utf8');
  const landing = fs.readFileSync(path.join(root, 'landing.html'), 'utf8');
  const server = fs.readFileSync(path.join(root, 'server.js'), 'utf8');
  assert.match(index, /My inventory/);
  assert.match(app, /pageHead\('YOUR BUSINESS','Inventory'/);
  assert.match(app, /Add inventory item/);
  assert.match(workspace, /Import supplier files/);
  assert.match(workspace, /name="importFiles" multiple/);
  assert.match(workspace, /\['equipment', 'Inventory purchased'\]/);
  assert.match(app, /Preparing equipment'\?'Preparing inventory'/);
  assert.match(server, /Preparing equipment/);
  assert.doesNotMatch(landing, /equipment quotes|equipment quotations|Can I adjust equipment/i);
});


test('a smaller in-stock battery model is included in enough units to meet the recommendation', () => {
  const source = fs.readFileSync(path.join(root, 'app.js'), 'utf8');
  const selectedLine = source.split('\n').find(line => line.startsWith('function selectedEquipment('));
  const capacityLine = source.split('\n').find(line => line.startsWith('function aCapacity('));
  const warningLine = source.split('\n').find(line => line.startsWith('function equipmentWarnings(d){'));
  const quoteLine = source.split('\n').find(line => line.startsWith('function quoteItemsBase(d){'));
  assert.ok(selectedLine && capacityLine && warningLine && quoteLine);
  const build = new Function('db', selectedLine + '\n' + capacityLine + '\n' + warningLine + '\n' + quoteLine + '\nreturn { selectedEquipment, quoteItems: quoteItemsBase, equipmentWarnings };');
  const { selectedEquipment, quoteItems, equipmentWarnings } = build({ catalog: [
    { category: 'Inverter', brand: 'Test', name: 'Inverter', capacity: 1, stock: 'In stock', price: 1, cost: 1 },
    { category: 'Battery', brand: 'Test', name: '5 kWh battery', capacity: 5, stock: 'In stock', price: 100, cost: 80 },
    { category: 'Solar panel', brand: 'Test', name: 'Panel', capacity: 600, unit: 'W', stock: 'In stock', price: 1, cost: 1 }
  ] });
  const battery = selectedEquipment('Battery', 5.5);
  assert.equal(battery.capacity, 5);
  assert.equal(quoteItems({ inverter: 1, battery: 5.5, pv: 1.5 }).find(item => item.label.includes('battery')).qty, 2);
  assert.ok(equipmentWarnings({ inverter: 1, battery: 5.5 }).some(warning => warning.includes('2 × 5 kWh')));
});
