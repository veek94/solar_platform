'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const { normalizeCategory, schemaForCategory, citationsFromResponse, normalizeProposal } = require('../server/datasheet-lookup');

test('datasheet lookup normalizes recognized category casing from saved inventory', () => {
  assert.equal(normalizeCategory('Solar Panel'), 'Solar panel');
  assert.equal(normalizeCategory(' solar-panel '), 'Solar panel');
  assert.equal(normalizeCategory('Battery Charger'), '');
  assert.ok(schemaForCategory('Solar Panel'));
});

test('datasheet schema is strict and limited to the selected inventory category', () => {
  const schema = schemaForCategory('Solar panel');
  assert.equal(schema.additionalProperties, false);
  assert.deepEqual(schema.properties.specs.required, ['wp', 'voc', 'vmp', 'isc', 'tcVoc', 'tcVmp']);
  assert.equal(schema.properties.specs.properties.wp.type[1], 'null');
  assert.equal(schemaForCategory('Mounting hardware'), null);
});

test('only HTTPS citations from provider annotations or web-search sources are retained', () => {
  const citations = citationsFromResponse({ output: [
    { type: 'message', content: [{ type: 'output_text', annotations: [
      { type: 'url_citation', url: 'https://manufacturer.example/datasheet.pdf', title: 'Manufacturer Datasheet' },
      { type: 'url_citation', url: 'http://unsafe.example/file' },
      { type: 'url_citation', url: 'https://user:pass@unsafe.example/file' },
      { type: 'url_citation', url: 'https://manufacturer.example/datasheet.pdf', title: 'Duplicate' }
    ] }] },
    { type: 'web_search_call', action: { sources: [{ url: 'https://authorized.example/product', title: 'Authorized supplier' }] } }
  ] });
  assert.deepEqual(citations, [
    { url: 'https://manufacturer.example/datasheet.pdf', title: 'Manufacturer Datasheet' },
    { url: 'https://authorized.example/product', title: 'Authorized supplier' }
  ]);
});

test('proposal accepts only normalized sizing values for a cited exact model', () => {
  const citations = [{ url: 'https://manufacturer.example/model', title: 'Model datasheet' }];
  const proposal = normalizeProposal('Inverter', {
    modelMatch: true, matchedModel: 'Hybrid X', evidence: 'Exact model shown on source.', confidence: 0.86,
    specs: { ratedVa: 5000, surgeVa: 10000, systemV: 48, vdcMax: 500, mpptMin: 120, mpptMax: 450, nMppt: 2, maxIscPerMppt: 30, maxPvInputW: 6000, cost: 1000 }
  }, citations);
  assert.equal(proposal.modelMatch, true);
  assert.equal(proposal.specs.ratedVa, 5000);
  assert.equal(proposal.specs.systemV, 48);
  assert.equal(Object.hasOwn(proposal.specs, 'cost'), false);
  assert.deepEqual(proposal.citations, citations);
});

test('unmatched models and uncited matches cannot produce proposed specification values', () => {
  const specs = { wp: 550, voc: 49, vmp: 41, isc: 14, tcVoc: -0.0025, tcVmp: -0.0028 };
  const unmatched = normalizeProposal('Solar panel', { modelMatch: false, specs }, [{ url: 'https://manufacturer.example', title: 'Source' }]);
  assert.deepEqual(unmatched.specs, {});
  const uncited = normalizeProposal('Solar panel', { modelMatch: true, specs }, []);
  assert.deepEqual(uncited.specs, {});
});

test('out-of-range datasheet values are discarded while valid partial values remain reviewable', () => {
  const proposal = normalizeProposal('Solar panel', {
    modelMatch: true, matchedModel: 'Panel A', evidence: 'Model shown.', confidence: 0.7,
    specs: { wp: 550, voc: 40, vmp: 42, isc: 14, tcVoc: 0, tcVmp: -0.002 }
  }, [{ url: 'https://manufacturer.example/panel-a', title: 'Panel A Datasheet' }]);
  assert.equal(proposal.specs.wp, 550);
  assert.equal(Object.hasOwn(proposal.specs, 'vmp'), false);
  assert.equal(Object.hasOwn(proposal.specs, 'tcVoc'), false);
  assert.equal(proposal.specs.tcVmp, -0.002);
});

test('inventory UI requires lookup consent and gives a reviewed result a normal inventory save action', () => {
  const app = fs.readFileSync(path.join(__dirname, '..', 'app.js'), 'utf8');
  assert.match(app, /data-datasheet-consent/);
  assert.match(app, /data-action="lookup-datasheet" disabled/);
  assert.match(app, /data-action="open-datasheet-lookup"/);
  assert.match(app, /apply\.dataset\.action='apply-datasheet-values'/);
  assert.match(app, /save\.dataset\.action='save-datasheet-values'/);
  assert.match(app, /reviewed\.dataset\.datasheetSourceReviewed='true'/);
  assert.match(app, /save\.disabled=true/);
  assert.match(app, /save\.disabled=!reviewed\.checked/);
  assert.match(app, /form\.requestSubmit\(\)/);
  assert.match(app, /function copySelectedDatasheetValues\(/);
  assert.match(app, /fetch\('\/api\/catalog\/datasheet-lookup'/);
  assert.match(app, /normal inventory save and keeps all unselected values unchanged/);
});

test('datasheet save UI is included in the current app asset and service-worker caches', () => {
  const html = fs.readFileSync(path.join(__dirname, '..', 'index.html'), 'utf8');
  const worker = fs.readFileSync(path.join(__dirname, '..', 'service-worker.js'), 'utf8');
  const appVersion = html.match(/<script src="\/app\.js\?v=(\d+)"><\/script>/)?.[1];
  assert.ok(appVersion, 'index.html declares a versioned app.js asset');
  assert.match(worker, new RegExp(`'\\./app\\.js\\?v=${appVersion}'`));
  assert.match(worker, /const CACHE_NAME = 'sunwise-shell-v\d+'/);
  assert.match(worker, /'\.\/shared\/sample-project\.js\?v=1'/);
});
