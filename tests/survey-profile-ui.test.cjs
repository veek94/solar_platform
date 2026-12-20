const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const sizing = require('../shared/sizing.js');

function breakdownMarkup(windowChoice, profile) {
  const handlers = {};
  const form = {
    elements: {
      surveyMode: { value: 'aggregate' },
      backupStart: { value: String(windowChoice.start) },
      backupEnd: { value: String(windowChoice.end) }
    }
  };
  const window = {
    SunwiseSizing: sizing,
    SunwiseEngineeringSizing: sizing,
    SunwiseAppHandlers: {
      extend(name, factory) { handlers[name] = factory(() => ''); }
    }
  };
  const document = {
    querySelector() { return form; },
    addEventListener() {}
  };
  vm.runInNewContext(fs.readFileSync(path.join(__dirname, '..', 'survey-engineering.js'), 'utf8'), {
    window,
    document,
    fetch: () => Promise.resolve({ ok: false })
  });

  const load = {
    dailyEnergyKwh: 24,
    peakLoadKw: 1,
    backupHours: sizing.windowHours(windowChoice.start, windowChoice.end).length,
    backupWindow: windowChoice,
    profile
  };
  const design = sizing.calculateAggregateLoadDesign(load, 4.5, sizing.DEFAULT_SIZING_PARAMS, {
    window: windowChoice,
    profile,
    offGrid: true
  });
  return handlers.aggregateLoadBreakdownMarkup(design, 4.5, sizing.DEFAULT_SIZING_PARAMS, load);
}

test('G3 survey breakdown visibly shows flat and evening-heavy backup energy', () => {
  const windowChoice = { start: 18, end: 24 };
  const flat = breakdownMarkup(windowChoice, { night: 0.25, day: 0.5, evening: 0.25 });
  const eveningHeavy = breakdownMarkup(windowChoice, { night: 0.1, day: 0.3, evening: 0.6 });

  assert.match(flat, /Battery energy for backup/);
  assert.match(flat, /selected 6-hour backup window/);
  assert.match(flat, /6 kWh estimated/);
  assert.match(eveningHeavy, /selected 6-hour backup window/);
  assert.match(eveningHeavy, /14\.4 kWh estimated/);
});

test('G3 survey breakdown identifies a 22:00–04:00 window as six hours', () => {
  const markup = breakdownMarkup({ start: 22, end: 4 }, { night: 0.25, day: 0.5, evening: 0.25 });
  assert.match(markup, /selected 6-hour backup window/);
});
