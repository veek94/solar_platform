'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');

test('recovery opens the reset form and removes the token from the address bar', () => {
  const source = fs.readFileSync('app.js', 'utf8');
  const start = source.indexOf('let passwordRecoveryToken');
  const end = source.indexOf('function showWorkspaceIdentityGate', start);
  assert.ok(start >= 0 && end > start);
  const root = { innerHTML: '', querySelector: () => ({}) };
  const listeners = {};
  let replacement;
  const token = 'A'.repeat(43);
  const context = {
    URL, URLSearchParams,
    location: { href: 'https://example.test/workspace#reset-password=' + token },
    history: { state: null, replaceState: (_state, _title, url) => { replacement = url; } },
    document: {
      body: { classList: { add() {} } },
      querySelector: () => root,
      addEventListener: (name, handler) => { listeners[name] = handler; }
    }
  };
  vm.runInNewContext(source.slice(start, end) + '\nresult = takePasswordRecoveryToken();', context);
  assert.equal(context.result, true);
  assert.equal(replacement, '/workspace');
  assert.match(root.innerHTML, /Set a new password/);
  assert.match(root.innerHTML, /autocomplete="new-password"/);
  assert.doesNotMatch(root.innerHTML, new RegExp(token));
  assert.ok(listeners.submit && listeners.click);
  assert.match(source, /data-action="forgot-password">Forgot password\?/);
});
