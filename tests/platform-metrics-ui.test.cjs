const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const { calculateProductMetrics, calculateMetricTrend } = require('../server/product-metrics');

class Element {
  constructor() {
    this.children = []; this.attributes = {}; this.listeners = {}; this.dataset = {};
    this.style = {}; this.classList = { add() {}, remove() {} }; this.value = ''; this.textContent = '';
  }
  append(...items) { this.children.push(...items); }
  replaceChildren(...items) { this.children = items; }
  setAttribute(key, value) { this.attributes[key] = value; }
  addEventListener(type, listener) { this.listeners[type] = listener; }
  click() { return this.listeners.click?.(); }
  showModal() { this.open = true; }
  close() { this.open = false; this.listeners.close?.(); }
}

test('metric cards open explanations and interactive trends, and date presets reload', async () => {
  const elements = new Map();
  const byId = id => {
    if (!elements.has(id)) elements.set(id, new Element());
    return elements.get(id);
  };
  const presets = [7, 30, 90].map(days => {
    const element = new Element(); element.dataset.days = String(days); return element;
  });
  const calls = [];
  const context = {
    document: { getElementById: byId, querySelectorAll: () => presets, createElement: () => new Element() },
    SunwiseFeedback: { beginButton: () => () => {}, setStatus: (el, text) => { el.textContent = text; } },
    Date, Intl, Number, String, Math, URLSearchParams, AbortController,
    fetch: async url => {
      calls.push(url);
      const params = new URL(url, 'http://localhost').searchParams;
      const options = { from: params.get('from'), to: params.get('to') };
      const result = calculateProductMetrics(options);
      if (params.has('metric')) result.trend = calculateMetricTrend(options, params.get('metric'));
      return { ok: true, json: async () => result };
    }
  };
  vm.runInNewContext(fs.readFileSync('platform-metrics.js', 'utf8'), context);
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(byId('metrics-grid').children.length, 8);
  await byId('metrics-grid').children[0].click();
  assert.equal(byId('metric-detail').open, true);
  assert.match(byId('detail-description').textContent, /seven days/);
  assert.ok(byId('trend-chart').children.length > 1);
  byId('trend-chart').children[0].click();
  assert.equal(byId('trend-chart').children[0].attributes['aria-pressed'], 'true');
  assert.match(byId('trend-selection').textContent, /Not available yet/);
  byId('close-detail').click();
  assert.equal(byId('metric-detail').open, false);
  presets[0].click();
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(presets[0].attributes['aria-pressed'], 'true');
  assert.ok(calls.some(url => url.includes('metric=activation_7d')));
});
