const assert = require('node:assert/strict');
const { spawn } = require('node:child_process');
const crypto = require('node:crypto');
const fs = require('node:fs');
const net = require('node:net');
const os = require('node:os');
const path = require('node:path');
const test = require('node:test');
const { validateSurveyCreate } = require('../server/commands/sync-survey');

const serverPath = path.join(__dirname, '..', 'server.js');

async function freePort() {
  const server = net.createServer();
  await new Promise((resolve, reject) => server.listen(0, '127.0.0.1', error => error ? reject(error) : resolve()));
  const port = server.address().port;
  await new Promise((resolve, reject) => server.close(error => error ? reject(error) : resolve()));
  return port;
}

async function waitForServer(url, child) {
  const deadline = Date.now() + 15000;
  while (Date.now() < deadline) {
    if (child.exitCode !== null) throw new Error(`Server exited during startup: ${child.__output}`);
    try { if ((await fetch(`${url}/healthz`)).ok) return; } catch {}
    await new Promise(resolve => setTimeout(resolve, 100));
  }
  throw new Error(`Server did not start: ${child.__output}`);
}

function surveyProject(id = 'prj-offline-test') {
  return {
    id, customer: 'Amina Yusuf', phone: '+2348012345678', email: '',
    name: 'Amina home', address: '12 Example Street', city: 'Lagos', state: 'Lagos',
    type: 'Residential', status: 'Quote ready', updated: 'Today', psh: 4.5, validity: '14 days',
    appliances: [{ name: 'Television', qty: 1, watts: 100, useFactor: 1, dutyCycle: 1, isMotor: false, surgeMult: null, hours: 4, backupHours: 4 }],
    items: [{ label: 'Draft system', qty: 1, price: 150000, cost: 100000 }],
    created: '2026-12-10'
  };
}

function command(clientId, baseVersion, project = surveyProject()) {
  return { clientId, type: 'survey.create', payload: { project }, baseVersion, createdAt: new Date().toISOString() };
}

test('offline survey command validates the client envelope and survey inputs', () => {
  const valid = command(crypto.randomUUID(), 1);
  assert.equal(validateSurveyCreate(valid).project.id, 'prj-offline-test');
  assert.throws(() => validateSurveyCreate({ ...valid, payload: { project: valid.payload.project, photoCount: 4, journalEntryId: crypto.randomUUID() } }), /up to three photos/i);
  assert.throws(() => validateSurveyCreate({ ...valid, extra: true }), /unsupported fields/i);
  assert.throws(() => validateSurveyCreate({ ...valid, baseVersion: 0 }), /base version/i);
  assert.throws(() => validateSurveyCreate({ ...valid, payload: { project: { ...valid.payload.project, appliances: [] } } }), /appliances/i);
});

test('authenticated offline sync creates once, returns duplicates, and exposes stale-version conflicts', async () => {
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'sunwise-survey-sync-'));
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
    let response = await fetch(`${url}/api/sync`, {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ items: [command(crypto.randomUUID(), 1)] })
    });
    assert.equal(response.status, 401);

    response = await fetch(`${url}/api/register`, {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ name: 'Offline Installer', email: `offline-${crypto.randomUUID()}@example.test`, password: 'test-only offline survey password' })
    });
    assert.equal(response.status, 201);
    const cookie = response.headers.get('set-cookie').split(';')[0];
    const registration = await response.json();
    const installerId = registration.installer.id;

    response = await fetch(`${url}/api/sync`, {
      method: 'POST', headers: { Cookie: cookie, 'Content-Type': 'application/json' },
      body: JSON.stringify({ installerId: crypto.randomUUID(), items: [command(crypto.randomUUID(), 1)] })
    });
    assert.equal(response.status, 403);

    const clientId = crypto.randomUUID();
    const first = command(clientId, 1);
    first.payload.photoCount = 3;
    first.payload.journalEntryId = crypto.randomUUID();
    response = await fetch(`${url}/api/sync`, {
      method: 'POST', headers: { Cookie: cookie, 'Content-Type': 'application/json' },
      body: JSON.stringify({ installerId, items: [first] })
    });
    assert.equal(response.status, 200);
    let payload = await response.json();
    assert.equal(payload.results[0].status, 'applied', JSON.stringify(payload));
    assert.equal(payload.results[0].version, 2);
    assert.equal(payload.results[0].project.id, 'prj-offline-test');

    const photoBytes = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10]);
    const photoId = crypto.randomUUID();
    const makePhoto = (id, index, baseVersion) => ({
      clientId: crypto.randomUUID(), type: 'survey.photo', baseVersion, createdAt: new Date().toISOString(),
      payload: {
        projectId: 'prj-offline-test', photoId: id, journalEntryId: first.payload.journalEntryId,
        name: `site-${index}.jpg`, contentType: 'image/jpeg', data: photoBytes.toString('base64')
      }
    });
    const photo = makePhoto(photoId, 1, 2);
    response = await fetch(`${url}/api/sync`, {
      method: 'POST', headers: { Cookie: cookie, 'Content-Type': 'application/json' },
      body: JSON.stringify({ installerId, items: [photo] })
    });
    payload = await response.json();
    assert.equal(payload.results[0].status, 'applied');
    assert.equal(payload.results[0].version, 3);
    assert.equal(payload.results[0].project.offlineSync.status, 'syncing');
    assert.equal(payload.results[0].project.offlineSync.uploadedPhotos, 1);
    assert.equal(payload.results[0].project.journal[0].photos.length, 1);
    response = await fetch(`${url}/api/projects/prj-offline-test/journal-media/${photoId}`, { headers: { Cookie: cookie } });
    assert.equal(response.status, 200);
    assert.deepEqual(Buffer.from(await response.arrayBuffer()), photoBytes);

    let currentVersion = 3;
    for (const index of [2, 3]) {
      const nextPhoto = makePhoto(crypto.randomUUID(), index, currentVersion);
      response = await fetch(`${url}/api/sync`, {
        method: 'POST', headers: { Cookie: cookie, 'Content-Type': 'application/json' },
        body: JSON.stringify({ installerId, items: [nextPhoto] })
      });
      payload = await response.json();
      assert.equal(payload.results[0].status, 'applied');
      currentVersion = payload.results[0].version;
      assert.equal(payload.results[0].project.offlineSync.status, index === 3 ? 'synced' : 'syncing');
    }
    assert.equal(currentVersion, 5);
    assert.equal(payload.results[0].project.offlineSync.uploadedPhotos, 3);
    assert.equal(payload.results[0].project.journal[0].photos.length, 3);

    response = await fetch(`${url}/api/sync`, {
      method: 'POST', headers: { Cookie: cookie, 'Content-Type': 'application/json' },
      body: JSON.stringify({ installerId, items: [photo] })
    });
    payload = await response.json();
    assert.equal(payload.results[0].status, 'duplicate');
    assert.equal(payload.version, 5);

    const repeatedPhoto = { ...photo, clientId: crypto.randomUUID(), baseVersion: 2 };
    response = await fetch(`${url}/api/sync`, {
      method: 'POST', headers: { Cookie: cookie, 'Content-Type': 'application/json' },
      body: JSON.stringify({ installerId, items: [repeatedPhoto] })
    });
    payload = await response.json();
    assert.equal(payload.results[0].status, 'conflict');
    response = await fetch(`${url}/api/sync`, {
      method: 'POST', headers: { Cookie: cookie, 'Content-Type': 'application/json' },
      body: JSON.stringify({ installerId, items: [repeatedPhoto] })
    });
    payload = await response.json();
    assert.equal(payload.results[0].status, 'conflict');
    response = await fetch(`${url}/api/projects/prj-offline-test/journal-media/${photoId}`, { headers: { Cookie: cookie } });
    assert.equal(response.status, 200, 'a stale retry must not delete an already-linked photo');

    response = await fetch(`${url}/api/sync`, {
      method: 'POST', headers: { Cookie: cookie, 'Content-Type': 'application/json' },
      body: JSON.stringify({ installerId, items: [first] })
    });
    payload = await response.json();
    assert.equal(payload.results[0].status, 'duplicate');
    assert.equal(payload.version, 5);

    response = await fetch(`${url}/api/sync`, {
      method: 'POST', headers: { Cookie: cookie, 'Content-Type': 'application/json' },
      body: JSON.stringify({ installerId, items: [command(crypto.randomUUID(), 2, surveyProject('prj-stale'))] })
    });
    payload = await response.json();
    assert.equal(payload.results[0].status, 'conflict');
    assert.equal(payload.results[0].version, 5);
    assert.equal(payload.results[0].serverCopy, null);

    response = await fetch(`${url}/api/sync`, {
      method: 'POST', headers: { Cookie: cookie, 'Content-Type': 'application/json' },
      body: JSON.stringify({ installerId, items: [command(crypto.randomUUID(), 3, surveyProject('prj-offline-test'))] })
    });
    payload = await response.json();
    assert.equal(payload.results[0].status, 'conflict');
    assert.equal(payload.results[0].serverCopy.id, 'prj-offline-test');

    const later = command(crypto.randomUUID(), 3, surveyProject('prj-after-conflict'));
    response = await fetch(`${url}/api/sync`, {
      method: 'POST', headers: { Cookie: cookie, 'Content-Type': 'application/json' },
      body: JSON.stringify({ installerId, items: [command(crypto.randomUUID(), 2, surveyProject('prj-conflict-first')), later] })
    });
    payload = await response.json();
    assert.deepEqual(payload.results.map(item => item.status), ['conflict', 'rejected']);

    response = await fetch(`${url}/api/workspace`, { headers: { Cookie: cookie } });
    payload = await response.json();
    assert.equal(payload.workspace.projects.length, 1);
    assert.equal(payload.workspace.projects[0].id, 'prj-offline-test');
    assert.equal(payload.workspace.projects[0].offlineSync.status, 'synced');
    assert.equal(payload.workspace.projects[0].journal[0].photos.length, 3);
  } finally {
    if (child.exitCode === null) child.kill('SIGTERM');
    await new Promise(resolve => {
      if (child.exitCode !== null) resolve();
      else child.once('exit', resolve);
    });
    fs.rmSync(dataDir, { recursive: true, force: true });
  }
});
