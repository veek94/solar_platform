'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const vm = require('node:vm');

test('an estimate in flight cannot restore a result or a lead after the sizing inputs change', async () => {
  const landing = fs.readFileSync(path.join(__dirname, '..', 'landing.js'), 'utf8');
  const start = landing.indexOf('  let leadRoutingEnabled = false;');
  const end = landing.indexOf('  publicLeadForm?.addEventListener', start);
  assert.ok(start >= 0 && end > start);
  const handlers = new Map();
  const lead = { hidden: true };
  const result = { hidden: true };
  const status = { textContent: '' };
  const button = { disabled: false, isConnected: true };
  const elementById = new Map([['public-sizing-submit', button]]);
  const mode = { value: 'loads' };
  const fields = new Map([['state', 'LAGOS'], ['dailyEnergyKwh', '4'], ['peakLoadKw', '2'], ['backupHours', '6']]);
  let reply;
  vm.runInNewContext(landing.slice(start, end) + '\nleadRoutingEnabled = true;', {
    publicSizingForm: {
      querySelectorAll: () => [],
      addEventListener: (name, handler) => handlers.set(name, handler)
    },
    publicSizingState: { add() {} },
    publicSizingStatus: status,
    publicSizingResult: result,
    publicLeadRequest: lead,
    document: { getElementById(id) {
      if (!elementById.has(id)) elementById.set(id, { textContent: '' });
      return elementById.get(id);
    } },
    FormData: class { get(key) { return key === 'mode' ? mode.value : fields.get(key); } },
    fetch: url => url === '/peak-sun-hours.json'
      ? Promise.resolve({ ok: true, json: async () => ({ states: {} }) })
      : new Promise(resolve => { reply = resolve; })
  });
  const estimate = {
    stateCode: 'LAGOS', dailyEnergyKwh: 4, backupHours: 6, peakSunHours: 4,
    ranges: Object.fromEntries(['inverterKva', 'batteryKwh', 'arrayKwp'].map(key => [key, { minimum: 2, roundedEstimate: 2.5 }]))
  };
  const submit = () => handlers.get('submit')({ preventDefault() {} });
  const first = submit();
  fields.set('dailyEnergyKwh', '5');
  handlers.get('input')();
  reply({ ok: true, json: async () => estimate });
  await first;
  assert.equal(result.hidden, true);
  assert.equal(lead.hidden, true);
  assert.equal(button.disabled, false);

  const second = submit();
  reply({ ok: true, json: async () => ({ ...estimate, dailyEnergyKwh: 5 }) });
  await second;
  assert.equal(result.hidden, false);
  assert.equal(lead.hidden, false);
  assert.match(elementById.get('public-sizing-context').textContent, /^5 kWh\/day/);
});
