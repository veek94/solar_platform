'use strict';

const assert = require('node:assert/strict');
const { createHash, randomBytes, randomUUID } = require('node:crypto');
const { spawn } = require('node:child_process');
const fs = require('node:fs');
const net = require('node:net');
const os = require('node:os');
const path = require('node:path');
const test = require('node:test');
const { encodeStore } = require('../store-crypto');

test('installer publishes, updates and revokes a portfolio for a visitor', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'sunwise-portfolio-'));
  const portServer = net.createServer();
  await new Promise(resolve => portServer.listen(0, '127.0.0.1', resolve));
  const port = portServer.address().port;
  await new Promise(resolve => portServer.close(resolve));
  const key = randomBytes(32), token = randomBytes(32).toString('base64url'), id = randomUUID();
  const now = new Date().toISOString(), photoId = randomUUID();
  const installer = { id, name: 'Test Installer', email: 'test@example.test', businessProfile: { businessName: 'Test Solar', city: 'Lagos' }, workspace: {
    projects: [{ id: 'project-1', name: 'Sample installation', status: 'Completed', city: 'Lagos', createdAt: now,
      journal: [{ id: 'entry-1', stage: 'completed', createdAt: now, includeInPortfolio: true, photos: [{ id: photoId, public: true }] }] }]
  } };
  const otherId = randomUUID(), otherToken = randomBytes(32).toString('base64url');
  fs.writeFileSync(path.join(dir, 'store.json'), encodeStore({ installers: [installer, { id: otherId, name: 'Other', workspace: { projects: [] } }], sessions: [
    { hash: createHash('sha256').update(token).digest('hex'), installerId: id, expires: Date.now() + 60000 },
    { hash: createHash('sha256').update(otherToken).digest('hex'), installerId: otherId, expires: Date.now() + 60000 }
  ] }, key));
  const child = spawn(process.execPath, [path.join(__dirname, '..', 'server.js')], { cwd: path.join(__dirname, '..'), env: {
    ...process.env, NODE_ENV: 'test', HOST: '127.0.0.1', PORT: String(port), STORAGE_BACKEND: 'file', DATA_DIR: dir,
    DATABASE_URL: '', TEST_POSTGRES_URL: '', DATA_ENCRYPTION_KEY: key.toString('base64'), PUBLIC_ORIGIN: ''
  }, stdio: 'ignore' });
  const base = `http://127.0.0.1:${port}`;
  const headers = { Cookie: `sunwise_session=${token}`, Origin: base, 'Content-Type': 'application/json' };
  try {
    let ready = false;
    for (let i = 0; i < 100 && !ready; i++) {
      try { ready = (await fetch(`${base}/healthz`)).ok; } catch {}
      if (!ready) await new Promise(resolve => setTimeout(resolve, 100));
    }
    assert.ok(ready, 'local workspace starts');
    const get = await fetch(`${base}/api/account/public-portfolio`, { headers });
    assert.equal(get.status, 200);
    assert.equal((await get.json()).projects[0].label, 'Sample installation');
    const save = body => fetch(`${base}/api/account/public-portfolio`, { method: 'PUT', headers, body: JSON.stringify(body) });
    const selection = { published: true, permissionConfirmed: true, showLocation: true, projectIds: ['project-1'], entryIds: ['entry-1'], photoIds: [photoId], projectDetails: { 'project-1': { title: 'Home solar', summary: 'Solar installation for a home.' } } };
    const published = await save(selection);
    assert.equal(published.status, 200);
    const { url } = await published.json();
    const slug = new URL(url).pathname.split('/').pop();
    assert.equal((await fetch(url)).status, 200);
    const publicView = await (await fetch(`${base}/api/public/portfolios/${slug}`)).json();
    assert.equal(publicView.projects[0].title, 'Home solar');
    assert.equal(publicView.projects[0].updates[0].photos.length, 1);
    selection.projectDetails['project-1'].title = 'Updated home solar';
    assert.equal((await save(selection)).status, 200);
    assert.equal((await (await fetch(`${base}/api/public/portfolios/${slug}`)).json()).projects[0].title, 'Updated home solar');
    assert.equal((await save({ published: false, permissionConfirmed: false, showLocation: false, projectIds: [], entryIds: [], photoIds: [], revokeLink: true })).status, 200);
    assert.equal((await fetch(`${base}/api/public/portfolios/${slug}`)).status, 404);
    const create = await fetch(`${base}/api/account/portfolio-projects`, { method: 'POST', headers,
      body: JSON.stringify({ title: 'Manual installation', summary: 'A home system', location: 'Lagos' }) });
    assert.equal(create.status, 200);
    const manualId = (await create.json()).id;
    const manualPath = `${base}/api/account/portfolio-projects/${manualId}`;
    const otherHeaders = { ...headers, Cookie: `sunwise_session=${otherToken}` };
    assert.equal((await fetch(manualPath, { method: 'DELETE', headers: otherHeaders })).status, 404);
    const upload = await fetch(manualPath + '/photos', { method: 'POST', headers, body: JSON.stringify({
      name: 'test.png', contentType: 'image/png',
      data: 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jRZkAAAAASUVORK5CYII='
    }) });
    assert.equal(upload.status, 201);
    const manualPhotoId = (await upload.json()).id;
    assert.equal((await fetch(manualPath + '/photos/' + manualPhotoId, { headers: otherHeaders })).status, 404);
    const manualSelection = { published: true, permissionConfirmed: true, showLocation: true, projectIds: [], entryIds: [], photoIds: [], manualIds: [manualId] };
    const publication = await save(manualSelection);
    assert.equal(publication.status, 200);
    const manualSlug = new URL((await publication.json()).url).pathname.split('/').pop();
    const manualPublic = await (await fetch(`${base}/api/public/portfolios/${manualSlug}`)).json();
    assert.equal(manualPublic.projects[0].title, 'Manual installation');
    const publicPhoto = `${base}${manualPublic.projects[0].updates[0].photos[0].url}`;
    assert.equal((await fetch(publicPhoto)).status, 200);
    assert.equal((await fetch(manualPath, { method: 'PUT', headers, body: JSON.stringify({ title: 'Edited', summary: '', location: '' }) })).status, 200);
    assert.equal((await fetch(publicPhoto)).status, 404, 'editing requires a fresh selection and consent');
    assert.equal((await fetch(manualPath, { method: 'DELETE', headers })).status, 200);
    assert.equal((await save(manualSelection)).status, 400);
  } finally {
    child.kill();
    if (child.exitCode === null) await new Promise(resolve => child.once('exit', resolve));
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
