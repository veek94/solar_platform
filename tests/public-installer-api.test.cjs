'use strict';

const assert = require('node:assert/strict');
const { createHash, randomBytes } = require('node:crypto');
const { spawn } = require('node:child_process');
const fs = require('node:fs');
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

test('public installer profile is opt-in, renders a public route, and never exposes contact or registration data', async () => {
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'sunwise-public-installer-'));
  const port = await freePort();
  const url = `http://127.0.0.1:${port}`;
  const key = randomBytes(32);
  const token = randomBytes(32).toString('base64url');
  const customerToken = randomBytes(32).toString('base64url');
  const pendingCustomerToken = randomBytes(32).toString('base64url');
  const installerId = 'a62eaa45-7961-45d1-9534-046c131a4f7c';
  const now = new Date().toISOString();
  const installer = {
    id: installerId, name: 'Test Installer', email: 'private@example.test', showPublicProfile: false,
    businessProfile: {
      businessName: 'Test Solar Ltd', registrationNumber: 'RC-991122', city: 'Ikeja', stateCode: 'LAGOS',
      phone: '+2348012345678', address: 'Private business address'
    },
    contactVerification: {
      email: { address: 'private@example.test', verifiedAt: now },
      phone: { number: '+2348012345678', verifiedAt: now }
    },
    workspace: { projects: [
      { id: 'p1', status: 'Completed', customerAccess: { tokenHash: createHash('sha256').update(customerToken).digest('hex'), createdAt: now, expiresAt: Date.now() + 60_000, revokedAt: null } },
      { id: 'p2', status: 'In progress', customerAccess: { tokenHash: createHash('sha256').update(pendingCustomerToken).digest('hex'), createdAt: now, expiresAt: Date.now() + 60_000, revokedAt: null } }
    ] }
  };
  fs.writeFileSync(path.join(dataDir, 'store.json'), encodeStore({
    installers: [installer], sessions: [{ hash: createHash('sha256').update(token).digest('hex'), installerId, expires: Date.now() + 60_000 }]
  }, key), { mode: 0o600 });
  const child = spawn(process.execPath, [path.join(__dirname, '..', 'server.js')], {
    cwd: path.join(__dirname, '..'),
    env: { ...process.env, NODE_ENV: 'test', HOST: '127.0.0.1', PORT: String(port), STORAGE_BACKEND: 'file', DATA_DIR: dataDir, DATABASE_URL: '', TEST_POSTGRES_URL: '', DATA_ENCRYPTION_KEY: key.toString('base64'), PUBLIC_ORIGIN: '' },
    stdio: ['ignore', 'pipe', 'pipe']
  });
  child.__output = '';
  child.stdout.setEncoding('utf8').on('data', chunk => { child.__output += chunk; });
  child.stderr.setEncoding('utf8').on('data', chunk => { child.__output += chunk; });

  try {
    await waitForServer(url, child);
    const hidden = await fetch(`${url}/api/public/installers/test-solar-ltd-131a4f7c`);
    assert.equal(hidden.status, 404);

    const page = await fetch(`${url}/i/test-solar-ltd-131a4f7c`);
    assert.equal(page.status, 200);
    const pageHtml = await page.text();
    assert.match(pageHtml, /installer-profile/);
    assert.match(pageHtml, /public-installer\.js\?v=2/);
    const publicPhotoStyles = await fetch(`${url}/journal-public-photos.css?v=1`);
    assert.equal(publicPhotoStyles.status, 200);
    assert.match(await publicPhotoStyles.text(), /public-installer-photo-grid/);

    const enable = await fetch(`${url}/api/account/public-profile`, {
      method: 'PUT', headers: { Cookie: `sunwise_session=${token}`, 'Content-Type': 'application/json' }, body: JSON.stringify({ enabled: true })
    });
    assert.equal(enable.status, 200);
    const enabled = await enable.json();
    assert.equal(enabled.showPublicProfile, true);
    assert.equal(enabled.url, `${url}/i/test-solar-ltd-131a4f7c`);

    const publicResponse = await fetch(`${url}/api/public/installers/${enabled.slug}`);
    assert.equal(publicResponse.status, 200);
    const profile = await publicResponse.json();
    assert.equal(profile.businessName, 'Test Solar Ltd');
    assert.equal(profile.city, 'Ikeja');
    assert.equal(profile.verified, true);
    assert.equal(profile.completedJobs, 1);
    assert.deepEqual(profile.photos, []);
    for (const privateField of ['email', 'phone', 'address', 'registrationNumber', 'workspace', 'id']) assert.equal(Object.hasOwn(profile, privateField), false);

    const pngHeader = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);
    const upload = await fetch(`${url}/api/projects/p1/journal-media`, {
      method: 'POST', headers: { Cookie: `sunwise_session=${token}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ name: 'private-customer-details.png', contentType: 'image/png', data: pngHeader.toString('base64') })
    });
    assert.equal(upload.status, 201);
    const uploadedPhoto = await upload.json();
    const storePath = path.join(dataDir, 'store.json');
    const stored = decodeStore(fs.readFileSync(storePath, 'utf8'), key, { requireEncryption: true });
    const storedProject = stored.installers.find(item => item.id === installerId).workspace.projects.find(item => item.id === 'p1');
    storedProject.journal = [{
      id: 'private-entry-id', stage: 'completed', note: 'Private customer note', includeInPortfolio: false, createdAt: now,
      photos: [{ id: uploadedPhoto.id, name: uploadedPhoto.name, contentType: uploadedPhoto.contentType, public: false }]
    }];
    fs.writeFileSync(storePath, encodeStore(stored, key), { mode: 0o600 });
    const privateProfile = await (await fetch(`${url}/api/public/installers/${enabled.slug}`)).json();
    assert.deepEqual(privateProfile.photos, [], 'uploaded journal photos stay private unless the per-photo permission is enabled');
    const privatePhoto = await fetch(`${url}/api/public/installers/${enabled.slug}/photos/${uploadedPhoto.id}`);
    assert.equal(privatePhoto.status, 404);

    const shareStore = decodeStore(fs.readFileSync(storePath, 'utf8'), key, { requireEncryption: true });
    shareStore.installers.find(item => item.id === installerId).workspace.projects.find(item => item.id === 'p1').journal[0].photos[0].public = true;
    fs.writeFileSync(storePath, encodeStore(shareStore, key), { mode: 0o600 });
    const photoProfileResponse = await fetch(`${url}/api/public/installers/${enabled.slug}`);
    const photoProfile = await photoProfileResponse.json();
    assert.deepEqual(photoProfile.photos, [{ url: `/api/public/installers/${enabled.slug}/photos/${uploadedPhoto.id}` }]);
    assert.equal(JSON.stringify(photoProfile).includes('private-customer-details'), false);
    const publicPhoto = await fetch(`${url}${photoProfile.photos[0].url}`);
    assert.equal(publicPhoto.status, 200);
    assert.equal(publicPhoto.headers.get('content-type'), 'image/png');
    assert.equal(publicPhoto.headers.get('cache-control'), 'private, no-store');
    assert.deepEqual(Buffer.from(await publicPhoto.arrayBuffer()), pngHeader);

    const unshareStore = decodeStore(fs.readFileSync(storePath, 'utf8'), key, { requireEncryption: true });
    unshareStore.installers.find(item => item.id === installerId).workspace.projects.find(item => item.id === 'p1').journal[0].photos[0].public = false;
    fs.writeFileSync(storePath, encodeStore(unshareStore, key), { mode: 0o600 });
    assert.equal((await fetch(`${url}${photoProfile.photos[0].url}`)).status, 404, 'revoked permission immediately blocks the public photo URL');

    const incompleteConsent = await fetch(`${url}/api/customer/${customerToken}/rating`, {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ stars: 5, consentToPublicSummary: false })
    });
    assert.equal(incompleteConsent.status, 400);
    const earlyRating = await fetch(`${url}/api/customer/${pendingCustomerToken}/rating`, {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ stars: 5, consentToPublicSummary: true })
    });
    assert.equal(earlyRating.status, 409, 'a rating cannot be submitted before the installation is complete');
    const rating = await fetch(`${url}/api/customer/${customerToken}/rating`, {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ stars: 5, consentToPublicSummary: true })
    });
    assert.equal(rating.status, 200);
    const customerView = await fetch(`${url}/api/customer/${customerToken}`);
    assert.equal((await customerView.json()).project.ratingSubmitted, true);
    const duplicateRating = await fetch(`${url}/api/customer/${customerToken}/rating`, {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ stars: 4, consentToPublicSummary: true })
    });
    assert.equal(duplicateRating.status, 409);
    const ratedProfile = await (await fetch(`${url}/api/public/installers/${enabled.slug}`)).json();
    assert.equal(ratedProfile.averageRating, null, 'one rating is kept private until the three-rating threshold is met');
    assert.equal(ratedProfile.ratingCount, null);

    const disable = await fetch(`${url}/api/account/public-profile`, {
      method: 'PUT', headers: { Cookie: `sunwise_session=${token}`, 'Content-Type': 'application/json' }, body: JSON.stringify({ enabled: false })
    });
    assert.equal(disable.status, 200);
    assert.equal((await fetch(`${url}/api/public/installers/${enabled.slug}`)).status, 404);
    assert.equal((await fetch(`${url}${photoProfile.photos[0].url}`)).status, 404, 'disabling the public profile also blocks its photo URLs');
  } finally {
    child.kill();
    await new Promise(resolve => child.once('exit', resolve));
    fs.rmSync(dataDir, { recursive: true, force: true });
  }
});
