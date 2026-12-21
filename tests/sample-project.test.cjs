const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const sizing = require('../shared/sizing');
const sampleProject = require('../shared/sample-project');

test('sample quotation uses the same sizing result and equipment quantities as the landing sample', () => {
  const sample = sampleProject.createSampleProject(sizing);
  assert.equal(sample.result.ok, true);
  assert.equal(sample.result.loads.dailyWh, 5400);
  assert.equal(sample.result.inverter.ratedVa, 2000);
  assert.equal(sample.result.bank.modules, 2);
  assert.equal(sample.result.array.panels, 4);

  const pdf = Buffer.from(sampleProject.createSampleQuotePdf(sample.result, sample.catalog)).toString('ascii');
  assert.match(pdf, /^%PDF-1\.4/);
  assert.match(pdf, /SAMPLE QUOTATION PREVIEW/);
  assert.match(pdf, /Daily energy 5\.4 kWh/);
  assert.match(pdf, /2 x LiFePO4 battery module/);
  assert.match(pdf, /4 x 550 W solar panels/);
  assert.match(pdf, /Prices are omitted/);
  assert.match(pdf, /qualified person must verify the final design/);

  const xrefOffset = Number(pdf.match(/startxref\n(\d+)/)[1]);
  assert.equal(pdf.slice(xrefOffset, xrefOffset + 4), 'xref');
  const objectOffsets = [...pdf.matchAll(/^(\d{10}) 00000 n $/gm)].map(match => Number(match[1]));
  assert.equal(objectOffsets.length, 5);
  objectOffsets.forEach((offset, index) => assert.ok(pdf.startsWith(`${index + 1} 0 obj\n`, offset)));
});

test('landing sample quote status changes from preparing to ready when shared sizing succeeds', () => {
  const ids = ['year', 'sample-energy', 'sample-inverter', 'sample-battery', 'sample-pv', 'sample-peak', 'sample-backup',
    'hero-sample-energy', 'hero-sample-inverter', 'sample-sizing-version', 'sample-quote-download', 'sample-quote-status'];
  const elements = new Map(ids.map(id => [id, { textContent: '', disabled: id === 'sample-quote-download', addEventListener() {} }]));
  elements.get('sample-quote-status').textContent = 'Preparing the shared sizing estimate…';
  const document = {
    getElementById: id => elements.get(id) || null,
    querySelector: () => null,
    querySelectorAll: () => []
  };
  const window = { SunwiseEngineeringSizing: sizing, SunwiseSampleProject: sampleProject };
  const context = {
    document,
    window,
    matchMedia: () => ({ matches: false }),
    fetch: async url => url === '/api/public/landing'
      ? { ok: true, json: async () => ({ pricing: {}, proof: [], foundingSlotsRemaining: 0, business: null }) }
      : { ok: true, json: async () => ({}) }
  };
  const source = fs.readFileSync(path.join(__dirname, '..', 'landing.js'), 'utf8');
  vm.runInNewContext(source, context);

  assert.equal(elements.get('sample-quote-download').disabled, false);
  assert.match(elements.get('sample-quote-status').textContent, /^Ready to download\./);
});
