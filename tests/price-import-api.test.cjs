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
  const deadline = Date.now() + 10_000;
  while (Date.now() < deadline) {
    if (child.exitCode !== null) throw new Error(`Server exited during startup: ${child.__output}`);
    try { if ((await fetch(`${url}/healthz`)).ok) return; } catch {}
    await new Promise(resolve => setTimeout(resolve, 100));
  }
  throw new Error(`Server did not start: ${child.__output}`);
}

test('supplier price import is authenticated, reviewable, separates selling prices from cost, single-use, and cannot quote incomplete inventory', async () => {
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'sunwise-price-import-api-'));
  const encryptionKey = randomBytes(32);
  const sessionToken = randomBytes(32).toString('base64url');
  const installerId = 'c18abc96-c780-48d6-9ce3-2d31b7781023';
  const port = await freePort();
  const url = `http://127.0.0.1:${port}`;
  const benchmarkInstallers = Array.from({ length: 5 }, (_, index) => ({
    id: `f18abc96-c780-48d6-9ce3-${String(index + 1).padStart(12, '0')}`,
    name: `Market installer ${index + 1}`, email: `market-${index + 1}@example.test`,
    dataUseConsent: true, dataUseConsentAt: '2026-12-01T00:00:00.000Z',
    businessProfile: { serviceArea: 'National' },
    workspace: { projects: [], invoices: [], catalog: [] },
    priceHistory: [{
      catalogItemId: `market-item-${index + 1}`, productKey: 'acme hybrid 5kva', region: 'LAGOS',
      costKobo: 100_000 + index, priceKobo: 140_000, source: 'installer',
      validFrom: '2026-12-02', recordedAt: '2026-12-02T10:00:00.000Z'
    }]
  }));
  const initial = {
    installers: [{
      id: installerId, name: 'Test Installer', email: 'installer@example.test', version: 1,
      businessProfile: { businessName: 'Test Solar', serviceArea: 'Lagos' },
      workspace: {
        projects: [], invoices: [], catalog: [
          { id: 'inv-1', category: 'Inverter', brand: 'Acme', name: 'Hybrid 5kVA', cost: 1000, price: 1500, stock: 'In stock', capacity: 5, unit: 'kVA', technicalSpecs: { ratedVa: 5000, systemV: 48 } }
        ]
      }
    }, ...benchmarkInstallers],
    sessions: [{ hash: createHash('sha256').update(sessionToken).digest('hex'), installerId, expires: Date.now() + 60_000 }]
  };
  fs.writeFileSync(path.join(dataDir, 'store.json'), encodeStore(initial, encryptionKey), { mode: 0o600 });
  const child = spawn(process.execPath, [path.join(__dirname, '..', 'server.js')], {
    cwd: path.join(__dirname, '..'),
    env: {
      ...process.env, NODE_ENV: 'test', HOST: '127.0.0.1', PORT: String(port),
      STORAGE_BACKEND: 'file', DATA_DIR: dataDir, DATABASE_URL: '', TEST_POSTGRES_URL: '',
      DATA_ENCRYPTION_KEY: encryptionKey.toString('base64'), PUBLIC_ORIGIN: ''
    },
    stdio: ['ignore', 'pipe', 'pipe']
  });
  child.__output = '';
  child.stdout.setEncoding('utf8').on('data', chunk => { child.__output += chunk; });
  child.stderr.setEncoding('utf8').on('data', chunk => { child.__output += chunk; });
  const headers = { Cookie: `sunwise_session=${sessionToken}`, Origin: url, 'Content-Type': 'application/json' };
  const csv = [
    'sku,name,brand,kind,price_ngn,valid_from,review_note',
    'INV-1,Hybrid 5kVA,Acme,inverter,120000,2026-12-01,Verify the voltage',
    'BAT-1,Storage 5kWh,Acme,battery,500000,2026-12-01,'
  ].join('\n');

  try {
    await waitForServer(url, child);
    let response = await fetch(`${url}/api/catalog/prices/import-preview`, {
      method: 'POST', headers, body: JSON.stringify({ csv })
    });
    assert.equal(response.status, 200);
    const preview = await response.json();
    assert.deepEqual(preview.summary, { added: 1, changed: 1, unchanged: 0, rejected: 0 });
    assert.equal(preview.priceField, 'purchase_cost');
    assert.equal(preview.rows[0].reviewNote, 'Verify the voltage');
    assert.deepEqual(preview.rows.map(row => row.status), ['changed', 'added']);

    response = await fetch(`${url}/api/workspace`, { headers: { Cookie: headers.Cookie, Origin: url } });
    const before = await response.json();
    assert.equal(preview.rows[0].sellingPriceNgn, 1500);
    for (const sellingPrices of [{3:-1},{3:0.001},{2:100},{3:'50000'}]) {
      const invalid = await fetch(url+'/api/catalog/prices/import-confirm', {
        method:'POST',headers,body:JSON.stringify({token:preview.token,selectedRows:[3],sellingPrices})
      });
      assert.equal(invalid.status,400);
    }
    assert.equal(before.version, 1);
    assert.equal(before.workspace.catalog.length, 1, 'preview must not change inventory');

    response = await fetch(`${url}/api/catalog/prices/import-confirm`, {
      method: 'POST', headers, body: JSON.stringify({ token: preview.token, selectedRows: [2, 3], sellingPrices: {3:650000} })
    });
    assert.equal(response.status, 200);
    const applied = await response.json();
    assert.equal(applied.added, 1);
    assert.equal(applied.changed, 1);
    assert.equal(applied.version, 2);
    const existing = applied.catalog.find(item => item.id === 'inv-1');
    const draft = applied.catalog.find(item => item.supplierImportOnly === true);
    assert.equal(existing.cost, 120_000);
    assert.equal(existing.price, 1500, 'a distributor cost must not change the installer selling price');
    assert.ok(draft);
    assert.equal(draft.stock, 'On order');
    assert.equal(draft.price, 650000);

    response = await fetch(`${url}/api/catalog/prices/history?catalogItemId=inv-1`, { headers: { Cookie: headers.Cookie, Origin: url } });
    const history = await response.json();
    assert.equal(response.status, 200);
    assert.equal(history.history.length, 1);
    assert.equal(history.history[0].purchaseCostNgn, 120_000);
    assert.equal(history.history[0].sellingPriceNgn, 1500);
    assert.equal(history.history[0].source, 'supplier_import');

    response = await fetch(`${url}/api/catalog/prices/import-confirm`, {
      method: 'POST', headers, body: JSON.stringify({ token: preview.token, selectedRows: [2] })
    });
    assert.equal(response.status, 410, 'a confirm token can be consumed only once');

    const workspace = { ...before.workspace, catalog: applied.catalog, projects: [{
      id: 'project-1', name: 'Draft quotation', customer: 'Customer', status: 'Quote ready', appliances: [],
      items: [{ label: draft.name, catalogId: draft.id, qty: 1, price: 500_000, cost: 500_000 }]
    }] };
    response = await fetch(`${url}/api/workspace`, {
      method: 'PUT', headers, body: JSON.stringify({ workspace, baseVersion: applied.version })
    });
    assert.equal(response.status, 422);
    assert.match((await response.json()).error, /supplier-only draft/);

    const bypassCatalog = applied.catalog.map(item => item.id === draft.id ? {
      ...item, supplierImportOnly: undefined, stock: 'In stock', price: 650_000,
      technicalSpecs: { chemistry: 'lifepo4', moduleV: 48, moduleAh: 100, maxDischargeA: 100 }
    } : item);
    response = await fetch(`${url}/api/workspace`, {
      method: 'PUT', headers, body: JSON.stringify({ workspace: { ...before.workspace, catalog: bypassCatalog }, baseVersion: applied.version })
    });
    assert.equal(response.status, 422, 'the generic workspace route cannot bypass explicit supplier-draft promotion review');
    assert.match((await response.json()).error, /Make available/);

    response = await fetch(`${url}/api/catalog/supplier-drafts/promote`, {
      method: 'POST', headers, body: JSON.stringify({ catalogItemId: draft.id, baseVersion: applied.version, stock: 'In stock', sellingPriceNgn: 650_000, confirmDatasheet: true })
    });
    const incompletePromotion = await response.json();
    assert.equal(response.status, 422, `an incomplete battery datasheet cannot be promoted: ${JSON.stringify(incompletePromotion)}`);
    assert.match(incompletePromotion.error, /datasheet.*moduleV.*moduleAh.*maxDischargeA/i);

    response = await fetch(`${url}/api/catalog/supplier-drafts/promote`, {
      method: 'POST', headers, body: JSON.stringify({ catalogItemId: draft.id, baseVersion: applied.version, stock: 'In stock', sellingPriceNgn: 650_000, confirmDatasheet: false })
    });
    assert.equal(response.status, 400, 'promotion requires explicit datasheet confirmation');
    response = await fetch(`${url}/api/catalog/supplier-drafts/promote`, {
      method: 'POST', headers, body: JSON.stringify({ catalogItemId: draft.id, baseVersion: applied.version, stock: 'In stock', sellingPriceNgn: 0.001, confirmDatasheet: true })
    });
    assert.equal(response.status, 400, 'selling prices below one kobo are rejected');

    const completedDraft = { ...draft, technicalSpecs: { chemistry: 'lifepo4', moduleV: 48, moduleAh: 100, maxDischargeA: 100 } };
    const completeWorkspace = { ...before.workspace, catalog: applied.catalog.map(item => item.id === draft.id ? completedDraft : item) };
    response = await fetch(`${url}/api/workspace`, {
      method: 'PUT', headers, body: JSON.stringify({ workspace: completeWorkspace, baseVersion: applied.version })
    });
    assert.equal(response.status, 200, 'verified datasheet values can be saved while the row remains a supplier draft');
    const savedDraft = await response.json();
    response = await fetch(`${url}/api/catalog/supplier-drafts/promote`, {
      method: 'POST', headers, body: JSON.stringify({ catalogItemId: draft.id, baseVersion: savedDraft.version, stock: 'In stock', sellingPriceNgn: 650_000, confirmDatasheet: true })
    });
    assert.equal(response.status, 200);
    const promoted = await response.json();
    assert.equal(promoted.item.supplierImportOnly, undefined);
    assert.equal(promoted.item.stock, 'In stock');
    assert.equal(promoted.item.price, 650_000);
    assert.equal(promoted.version, savedDraft.version + 1);
    assert.equal(promoted.item.cost, 500_000, 'supplier price remains the private purchase cost');
    response = await fetch(`${url}/api/catalog/prices/history?catalogItemId=${encodeURIComponent(draft.id)}`, { headers: { Cookie: headers.Cookie, Origin: url } });
    const promotedHistory = await response.json();
    assert.equal(response.status, 200);
    assert.equal(promotedHistory.history[0].source, 'installer');
    assert.equal(promotedHistory.history[0].sellingPriceNgn, 650_000);

    response = await fetch(`${url}/api/account/data-use-consent`, {
      method: 'PUT', headers, body: JSON.stringify({ enabled: true })
    });
    assert.equal(response.status, 200);
    assert.equal((await response.json()).dataUseConsent, true);
    response = await fetch(`${url}/api/me`, { headers: { Cookie: headers.Cookie, Origin: url } });
    const me = await response.json();
    assert.equal(me.dataUseConsent, true);
    assert.ok(me.dataUseConsentAt);
    assert.equal(JSON.stringify(me).includes('priceHistory'), false, 'private price history is not exposed by the identity endpoint');

    response = await fetch(`${url}/api/catalog/price-benchmarks`, { headers: { Cookie: headers.Cookie, Origin: url } });
    let benchmarkResult = await response.json();
    assert.equal(response.status, 200);
    const comparison = benchmarkResult.comparisons.find(item => item.catalogItemId === 'inv-1');
    assert.equal(comparison.status, 'available', `five distinct, opted-in installers meet the publication threshold: ${JSON.stringify(benchmarkResult)}`);
    assert.equal(comparison.medianSellingPriceKobo, 140_000);
    assert.doesNotMatch(JSON.stringify(benchmarkResult), /market-item-|market-[1-5]@|costKobo|installerIds/);

    response = await fetch(`${url}/api/account/data-use-consent`, {
      method: 'PUT', headers, body: JSON.stringify({ enabled: false })
    });
    assert.equal(response.status, 200);
    assert.equal((await response.json()).dataUseConsent, false);
    response = await fetch(`${url}/api/catalog/price-benchmarks`, { headers: { Cookie: headers.Cookie, Origin: url } });
    benchmarkResult = await response.json();
    assert.equal(benchmarkResult.dataUseConsent, false);
    assert.equal(benchmarkResult.comparisons.find(item => item.catalogItemId === 'inv-1').status, 'available', 'opt-out stops contributing but does not hide qualified aggregate results');

    const saved = decodeStore(fs.readFileSync(path.join(dataDir, 'store.json'), 'utf8'), encryptionKey);
    assert.equal(saved.installers[0].priceHistory.length, 3);
    assert.equal(saved.installers[0].priceHistory.filter(entry => entry.source === 'supplier_import').length, 2);
    assert.equal(saved.installers[0].priceHistory.filter(entry => entry.source === 'installer').length, 1);
    assert.equal(saved.installers[0].dataUseConsent, false);
    assert.equal(saved.installers[0].dataUseConsentAt, null);
    const repeat = await (await fetch(url+'/api/catalog/prices/import-preview', {
      method:'POST',headers,body:JSON.stringify({csv})
    })).json();
    assert.equal(repeat.rows[0].status,'unchanged');
    const revised = await fetch(url+'/api/catalog/prices/import-confirm', {
      method:'POST',headers,body:JSON.stringify({token:repeat.token,selectedRows:[2],sellingPrices:{2:157500.25}})
    });
    assert.equal(revised.status,200);
    const product = (await revised.json()).catalog.find(item=>item.id==='inv-1');
    assert.equal(product.cost,120000);
    assert.equal(product.price,157500.25);
    const quote = fs.readFileSync(path.join(__dirname,'..','app.js'),'utf8').split('\n').find(line=>line.startsWith('function quoteItemsBase('));
    const [line] = require('node:vm').runInNewContext(quote+'\nquoteItemsBase({})',{db:{catalog:[product]},selectedEquipment:kind=>kind==='Inverter'?product:null});
    assert.equal(line.price,157500.25);
    assert.equal(line.cost,120000);
  } finally {
    child.kill('SIGTERM');
    await new Promise(resolve => child.once('exit', resolve));
    fs.rmSync(dataDir, { recursive: true, force: true });
  }
});
