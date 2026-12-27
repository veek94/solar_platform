'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const test = require('node:test');
const todayQueue = require('../shared/today-queue');

test('Today displays private installer offers, expiry time, and increments the navigation badge', async () => {
  const appContent = { innerHTML: '' };
  const offerSlot = { innerHTML: '' };
  const inboxSlot = { innerHTML: '' };
  const draftsSlot = { innerHTML: '' };
  const panel = { hidden: true };
  const badge = { textContent: '', setAttribute() {} };
  const crumb = { textContent: '' };
  const handlers = {
    render: () => 'rendered',
    extend(name, wrapper) { this[name] = wrapper(this[name]); }
  };
  const context = {
    window: { SunwiseAppHandlers: handlers, SunwiseTodayQueue: todayQueue, addEventListener() {} },
    document: {
      querySelector: selector => ({
        '#app-content': appContent,
        '#today-lead-offers-panel': panel,
        '#today-lead-offers': offerSlot,
        '#today-whatsapp-inbox': inboxSlot,
        '#today-agent-drafts': draftsSlot,
        '#today-count': badge,
        '#crumb-current': crumb
      })[selector] || null,
      addEventListener() {},
      getElementById: () => null
    },
    location: { hash: '', pathname: '/workspace', search: '' },
    history: { state: null, replaceState() {} },
    setTimeout, clearTimeout, setInterval() {},
    db: { projects: [], invoices: [] },
    activeInvoices: () => [],
    activeInstaller: { id: 'installer-1' },
    currentView: 'today', portalMode: false, apiMode: true,
    pageHead: () => '<header>Today</header>',
    esc: value => String(value).replace(/[&<>"']/g, character => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[character]),
    money: value => `₦${value}`,
    fetch: async url => {
      if (url === '/api/installer/lead-offers') return { ok: true, status: 200, json: async () => ({ offers: [{
        id: 'offer-1', city: 'Ikeja', stateCode: 'LAGOS', round: 1,
        offerExpiresAt: '2026-12-22T12:00:00.000Z',
        summary: { dailyEnergyKwh: 4.1, peakLoadKw: 0.6, backupHours: 8 }
      }] }) };
      if (url === '/api/agent/drafts') return { ok: true, status: 200, json: async () => ({ drafts: [] }) };
      return { ok: true, status: 200, json: async () => ({ receiveConfigured: false, messages: [] }) };
    }
  };
  vm.runInNewContext(fs.readFileSync(path.join(__dirname, '..', 'workspace-today.js'), 'utf8'), context);
  handlers.render();
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(panel.hidden, false);
  assert.match(offerSlot.innerHTML, /Ikeja · LAGOS/);
  assert.match(offerSlot.innerHTML, /Offer expires .* WAT/);
  assert.match(offerSlot.innerHTML, /Accept request/);
  assert.doesNotMatch(offerSlot.innerHTML, /customer@example|0803|Customer Name/);
  assert.equal(badge.textContent, '1');
  assert.equal(crumb.textContent, 'Today');
});
