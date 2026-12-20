const test = require('node:test');
const assert = require('node:assert/strict');
const peakSunHours = require('../peak-sun-hours.json');
const { monthlyValues, STATES, stateKey } = require('../scripts/sun-hours.js');

test('NASA POWER ETL averages each calendar month and ignores its month-13 summary', () => {
  const series = {};
  for (let year = 2015; year <= 2024; year++) {
    for (let month = 1; month <= 12; month++) series[`${year}${String(month).padStart(2, '0')}`] = String(month + (year - 2015) / 10);
    series[`${year}13`] = '-999';
  }
  const result = monthlyValues({ properties: { parameter: { ALLSKY_SFC_SW_DWN: series } } });
  assert.equal(result.design, 1.45);
  assert.equal(result.annual, 6.95);
});

test('NASA state-capital input covers all 36 states and FCT with unique selector keys', () => {
  assert.equal(STATES.length, 37);
  assert.equal(new Set(STATES.map(([state]) => stateKey(state))).size, 37);
  assert.ok(STATES.some(([state]) => state === 'Lagos'));
  assert.ok(STATES.some(([state]) => state === 'FCT'));
});

test('checked-in state solar resources distinguish Kano and Lagos and retain source metadata', () => {
  assert.notEqual(peakSunHours.states.KANO.design, peakSunHours.states.LAGOS.design);
  assert.equal(peakSunHours.states.KANO.source, 'NASA POWER');
  assert.equal(peakSunHours.states.LAGOS.source, 'NASA POWER');
  assert.equal(peakSunHours.period, '2015–2024');
  assert.equal(peakSunHours.plane, 'horizontal');
});
