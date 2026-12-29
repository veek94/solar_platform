const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');

class Element {
  constructor() { this.children = []; this.dataset = {}; this.listeners = {}; this.attributes = {}; this.style = {}; this.value = ''; }
  append(...nodes) { this.children.push(...nodes); }
  replaceChildren(...nodes) { this.children = nodes; }
  setAttribute(name, value) { this.attributes[name] = value; }
  addEventListener(name, fn) { this.listeners[name] = fn; }
  click() { return this.listeners.click?.(); }
  showModal() { this.open = true; }
  close() { this.open = false; this.listeners.close?.(); }
}
test('admin sections load account details and interactive traffic without exposing HTML', async () => {
  const nodes = new Map(), byId = id => {
    if (!nodes.has(id)) nodes.set(id, new Element());
    return nodes.get(id);
  };
  const tabs = ['metrics', 'accounts', 'traffic'].map(section => {
    const node = new Element(); node.dataset.section = section; return node;
  });
  byId('from-date').value = '2026-12-01'; byId('through-date').value = '2026-12-10';
  byId('account-plan').value = 'all';
  const calls = [];
  const context = {
    document: { getElementById: byId, querySelectorAll: () => tabs, createElement: () => new Element() },
    window: { addEventListener() {} }, Date, Number, Math, AbortController,
    fetch: async (_url, options) => {
      const body = JSON.parse(options.body); calls.push(body);
      if (_url.includes('/delete')) return { ok: true, json: async () => ({ ok: true }) };
      const data = body.view === 'accounts'
        ? { counts: { total: 1, registered: 1, free: 1, paid: 0 }, page: 1, pages: 1, matched: 1,
          accounts: [{ id: 'test-id', canDelete: true, name: '<script>', business: 'Solar', email: 'owner@example.test', plan: 'free', projects: 2, invoices: 1 }] }
        : { counts: { views: 3, startClicks: 1, whatsappClicks: 0, pricingViews: 1 }, sources: { search: 3 },
          buckets: [{ from: '2026-12-01', toExclusive: '2026-12-11', views: 3 }] };
      return { ok: true, json: async () => data };
    }
  };
  vm.runInNewContext(fs.readFileSync('platform-operations.js', 'utf8'), context);
  tabs[1].click(); await new Promise(resolve => setImmediate(resolve));
  assert.equal(calls[0].view, 'accounts');
  assert.equal(byId('account-list').children[0].children[0].children[0].children[0].textContent, '<script>');
  byId('account-list').children[0].children[2].children[0].click();
  assert.equal(byId('delete-account-dialog').open, true);
  byId('delete-account-email').value = 'wrong@example.test';
  await byId('delete-account-form').listeners.submit({ preventDefault() {} });
  assert.match(byId('delete-account-error').textContent, /does not match/);
  byId('delete-account-email').value = 'owner@example.test';
  byId('delete-account-password').value = 'test password';
  await byId('delete-account-form').listeners.submit({ preventDefault() {} });
  assert.equal(byId('delete-account-dialog').open, false);
  assert.equal(byId('delete-account-password').value, '');
  assert.equal(calls[1].confirmationEmail, 'owner@example.test');
  tabs[2].click(); await new Promise(resolve => setImmediate(resolve));
  assert.equal(calls.at(-1).view, 'traffic');
  byId('traffic-chart').children[0].click();
  assert.match(byId('traffic-selection').textContent, /3 views/);
});
