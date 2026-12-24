'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const vm = require('node:vm');
const fs = require('node:fs');
const path = require('node:path');
const source = fs.readFileSync(path.join(__dirname, '..', 'workspace-features.js'), 'utf8');

async function openImport(status, ok = true) {
  let modal, open;
  const calls = [];
  vm.runInNewContext(source, {
    apiMode: true, setInterval() {},
    window: { SunwiseAppHandlers: { extend() {} } },
    document: { addEventListener(name, handler) { if (name === 'sunwise:open-catalog-import') open = handler; } },
    fetch: async url => { calls.push(url); return { ok, json: async () => status }; },
    showModal: (...args) => { modal = args; }
  });
  await open();
  assert.deepEqual(calls, ['/api/copilot/status']);
  return modal;
}

test('missing monthly limits offer the reviewed supplier CSV flow without an AI upload', async () => {
  const [, notice, form] = await openImport({ configured: false, providerConfigured: true, spendProtectionConfigured: true, monthlySpendConfigured: false });
  assert.match(notice, /monthly AI plan limits/);
  assert.match(form, /supplier-price-import-preview-form/);
  assert.doesNotMatch(form, /name="consent"/);
  assert.match((await openImport({}, false))[1], /Could not check/);
});

test('configured AI keeps the multi-file picker and consent', async () => {
  const [, , form] = await openImport({ configured: true });
  assert.match(form, /name="importFiles" multiple/);
  assert.match(form, /name="consent" required/);
});
