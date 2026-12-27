'use strict';

const assert = require('node:assert/strict');
const test = require('node:test');
const { publicSizingEstimate, backupWindow } = require('../server/public-sizing');
const sunHours = require('../peak-sun-hours.json');

test('public sizing uses state resource and shared standard aggregate calculation', () => {
  const estimate = publicSizingEstimate({ dailyEnergyKwh: 4.1, peakLoadKw: 0.6, backupHours: 8, state: 'lagos' }, sunHours);
  assert.equal(estimate.estimateOnly, true);
  assert.equal(estimate.stateCode, 'LAGOS');
  assert.equal(estimate.peakSunHours, sunHours.states.LAGOS.design);
  assert.ok(estimate.ranges.inverterKva.minimum <= estimate.ranges.inverterKva.roundedEstimate);
  assert.ok(estimate.ranges.batteryKwh.minimum <= estimate.ranges.batteryKwh.roundedEstimate);
  assert.ok(estimate.ranges.arrayKwp.minimum <= estimate.ranges.arrayKwp.roundedEstimate);
  assert.match(estimate.disclaimer, /Planning estimate only/);
  for (const forbidden of ['brand', 'model', 'price', 'cost', 'product', 'customer']) {
    assert.equal(Object.hasOwn(estimate, forbidden), false);
  }
});

test('public sizing validates fields and never accepts contact or injected fields', () => {
  assert.throws(() => publicSizingEstimate({ dailyEnergyKwh: 4, peakLoadKw: 1, backupHours: 6, state: 'LAGOS', phone: '+2348000000000' }, sunHours), /supported sizing details only/);
  assert.throws(() => publicSizingEstimate({ dailyEnergyKwh: '4', peakLoadKw: 1, backupHours: 6, state: 'LAGOS' }, sunHours), /Daily energy/);
  assert.throws(() => publicSizingEstimate({ dailyEnergyKwh: 4, peakLoadKw: 1, backupHours: 6.5, state: 'LAGOS' }, sunHours), /whole number/);
  assert.throws(() => publicSizingEstimate({ dailyEnergyKwh: 30, peakLoadKw: 1, backupHours: 6, state: 'LAGOS' }, sunHours), /cannot exceed peak load/);
  assert.throws(() => publicSizingEstimate({ dailyEnergyKwh: 4, peakLoadKw: 1, backupHours: 6, state: 'NOT-A-STATE' }, sunHours), /Choose a Nigerian state/);
});

test('public backup windows preserve requested duration across midnight', () => {
  assert.deepEqual(backupWindow(6), { start: 18, end: 24 });
  assert.deepEqual(backupWindow(8), { start: 18, end: 2 });
  assert.deepEqual(backupWindow(24), { start: 0, end: 24 });
});

test('recovery planning separates the outage from normal energy use', () => {
  const sizing = require('../shared/sizing');
  const appliance = { qty: 1, watts: 1000, hours: 2, backupHours: 8 };
  const design = sizing.calculateDesign([appliance], 3.82, undefined, { offGrid: true });
  assert.equal(design.raw.energy, 2000);
  assert.equal(design.raw.backupEnergy, 8000);
  assert.equal(design.battery, 11.5);
  assert.equal(design.pv, 4);
  assert.ok(design.recovery.arrayYieldKwh >= design.recovery.ordinarySolarKwh + design.recovery.rechargeSolarKwh);
  const noBackup = sizing.calculateDesign([{ ...appliance, backupHours: 0 }], 3.82, undefined, { offGrid: true });
  assert.equal(noBackup.recovery.rechargeSolarKwh, 0);
  assert.equal(noBackup.pv, 1);
});

test('public sizing supports flat and explicit essential backup load', () => {
  const survey = { dailyEnergyKwh: 6, peakLoadKw: 1, backupHours: 8, state: 'LAGOS' };
  const flat = publicSizingEstimate(survey, sunHours);
  const essential = publicSizingEstimate({ ...survey, backupLoadKw: 0.5 }, sunHours);
  assert.equal(flat.backupProfile, 'flat-daily-average');
  assert.equal(flat.backupEnergyKwh, 2);
  assert.equal(essential.backupProfile, 'essential-load-average');
  assert.equal(essential.backupEnergyKwh, 4);
  assert.ok(essential.ranges.batteryKwh.roundedEstimate > flat.ranges.batteryKwh.roundedEstimate);
  assert.ok(essential.ranges.arrayKwp.minimum > flat.ranges.arrayKwp.minimum);
  assert.throws(() => publicSizingEstimate({ ...survey, backupLoadKw: 1.5 }, sunHours), /Average backup load/);
});
