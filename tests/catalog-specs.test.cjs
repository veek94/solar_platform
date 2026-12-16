const assert = require('node:assert/strict');
const test = require('node:test');
const specs = require('../catalog-specs');
const { sizingCategory, validateCatalogItem } = require('../shared/catalog-validation');

const complete = {
  'Solar panel': { wp: 550, voc: 49.5, vmp: 41.5, isc: 14, tcVoc: -0.0025, tcVmp: -0.0029 },
  Inverter: { ratedVa: 5000, surgeVa: 10000, systemV: 48, vdcMax: 500, mpptMin: 120, mpptMax: 450, nMppt: 2, maxIscPerMppt: 30, maxPvInputW: 6000 },
  Battery: { chemistry: 'lifepo4', moduleV: 48, moduleAh: 100, maxDischargeA: 100 },
  Cable: { csa: 16, ampacity: 130 },
  Breaker: { circuit: 1, ratedA: 32, ratedVoltageV: 240, interruptingKa: 6, poles: 2 }
};

test('catalog sizing fields match the engineering specification', () => {
  assert.deepEqual(specs.fieldsFor('Solar panel').map(field => field.key), ['wp', 'voc', 'vmp', 'isc', 'tcVoc', 'tcVmp']);
  assert.deepEqual(specs.fieldsFor('Inverter').map(field => field.key), ['ratedVa', 'surgeVa', 'systemV', 'vdcMax', 'mpptMin', 'mpptMax', 'nMppt', 'maxIscPerMppt', 'maxPvInputW']);
  assert.deepEqual(specs.fieldsFor('Cable').map(field => field.key), ['csa', 'ampacity']);
});

test('all sizing-critical inventory categories require complete valid datasheet specifications', () => {
  for (const [category, technicalSpecs] of Object.entries(complete)) {
    const result = validateCatalogItem({ category, technicalSpecs });
    assert.equal(result.valid, true, `${category} fixture should be valid`);
    const incomplete = validateCatalogItem({ category, technicalSpecs: {} });
    assert.equal(incomplete.valid, false, `${category} without datasheet data should be blocked`);
    assert.ok(incomplete.missing.length > 0, `${category} should list missing fields`);
  }
});

test('legacy catalog field aliases normalize to the specification field names', () => {
  const panel = specs.normalize('Solar panel', { wp: 550, vocV: 49.5, vmpV: 41.5, iscA: 14, tcVocPctPerC: -0.0025, tcVmpPctPerC: -0.0029 });
  assert.equal(panel.ready, true);
  assert.equal(panel.specs.voc, 49.5);
  assert.equal(panel.specs.tcVoc, -0.0025);
  const inverter = specs.normalize('Inverter', { ...complete.Inverter, maxIscPerMppt: undefined, maxIscPerMpptA: 30 });
  assert.equal(inverter.ready, true);
  const cable = specs.normalize('Cable', { csaMm2: 16, ampacityA: 130 });
  assert.deepEqual(cable.specs, { csa: 16, ampacity: 130 });
});

test('catalog validation recognizes sizing categories and uses panel capacity for rated watts', () => {
  assert.equal(sizingCategory('PV panel'), 'Solar panel');
  assert.equal(sizingCategory('Hybrid inverter'), 'Inverter');
  assert.equal(validateCatalogItem({ category: 'Panel', capacity: 550, technicalSpecs: { voc: 49.5, vmp: 41.5, isc: 14, tcVoc: -0.0025, tcVmp: -0.0029 } }).valid, true);
  assert.equal(validateCatalogItem({ category: 'Mounting hardware', name: 'Rail' }).valid, true);
});

test('invalid panel nameplate values are rejected', () => {
  const result = specs.normalize('Solar panel', { ...complete['Solar panel'], tcVoc: 0 });
  assert.equal(result.ready, false);
  assert.ok(result.invalid.includes('tcVoc'));
});

test('legacy panel corrections preserve existing fields and stay incomplete', () => {
  const { canEditIncompletePanel } = require('../shared/catalog-validation');
  const old = { id:'p', category:'Solar panel', capacity:60, technicalSpecs:{voc:45} };
  const updated = {...old, capacity:600, technicalSpecs:{wp:600,voc:45}};
  assert.equal(canEditIncompletePanel(old,updated),true);
  assert.equal(validateCatalogItem(updated).valid,false);
  assert.equal(canEditIncompletePanel(undefined,updated),false);
  assert.equal(canEditIncompletePanel(old,{...updated,technicalSpecs:{wp:600}}),false);
  assert.equal(canEditIncompletePanel(old,{...updated,capacity:60}),false);
  assert.equal(canEditIncompletePanel(old,{...updated,technicalSpecs:{wp:600,voc:-1}}),false);
});
