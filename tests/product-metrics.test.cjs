const assert = require('node:assert/strict');
const test = require('node:test');
const { calculateProductMetrics, createProductEvent, parseMetricsWindow } = require('../server/product-metrics');

const now = new Date('2026-12-10T12:00:00.000Z');
const installers = [
  { id: 'installer-a', createdAt: '2026-06-01T00:00:00.000Z', plan: 'pro', paidThrough: '2027-01-01' },
  { id: 'installer-b', createdAt: '2026-06-01T00:00:00.000Z', plan: 'free' },
  { id: 'installer-c', createdAt: '2026-03-01T00:00:00.000Z', plan: 'free' }
];

function event(name, createdAt, installerId, projectId, extra = {}) {
  return createProductEvent(name, createdAt, { installerId, projectId, ...extra });
}

test('product metrics calculate the definitions from privacy-safe events', () => {
  const events = [
    event('quote_sent', '2026-06-03T00:00:00.000Z', 'installer-a', 'project-a1'),
    event('quote_accepted', '2026-06-04T00:00:00.000Z', 'installer-a', 'project-a1'),
    event('quote_sent', '2026-11-15T00:00:00.000Z', 'installer-a', 'project-a2'),
    event('quote_sent', '2026-11-20T00:00:00.000Z', 'installer-b', 'project-b1'),
    event('quote_sent', '2026-11-21T00:00:00.000Z', 'installer-b', 'project-b2'),
    event('quote_sent', '2026-05-05T00:00:00.000Z', 'installer-c', 'project-c1'),
    createProductEvent('invoice_issued', '2026-11-01T00:00:00.000Z', { installerId: 'installer-a', projectId: 'project-a2', invoiceId: 'invoice-1' }),
    createProductEvent('payment_recorded', '2026-11-03T00:00:00.000Z', { installerId: 'installer-a', projectId: 'project-a2', invoiceId: 'invoice-1', amountKobo: 500000, method: 'payment_link' }),
    createProductEvent('payment_recorded', '2026-11-06T00:00:00.000Z', { installerId: 'installer-a', projectId: 'project-a2', invoiceId: 'invoice-1', amountKobo: 500000, method: 'installer_confirmed_transfer', fullyPaid: true })
  ];
  const { metrics } = calculateProductMetrics({ installers, events, from: '2026-01-01', to: '2026-12-11', now });
  const result = Object.fromEntries(metrics.map(item => [item.key, item.value]));
  assert.equal(result.activation_7d, 1 / 3);
  assert.equal(result.quotes_per_active_installer, 5 / 3);
  assert.equal(result.quote_to_accepted, 1 / 5);
  assert.equal(result.share_via_sunwise, 0.5);
  assert.equal(result.median_days_to_paid, 5);
  assert.equal(result.paid_conversion, 0.5);
  assert.equal(result.retention_90d, 1 / 3);
  assert.equal(metrics.length, 8);
  assert.equal(result.ai_cost_per_active_installer_month, 0);
  assert.ok(events.every(item => !JSON.stringify(item).includes('installer-a')));
});

test('AI cost is aggregated per active installer-month without exposing installer identifiers', () => {
  const events = [
    event('login', '2026-11-02T00:00:00.000Z', 'installer-a', 'project-a'),
    event('quote_sent', '2026-11-15T00:00:00.000Z', 'installer-b', 'project-b')
  ];
  const aiUsageLog = [
    { installerId: 'installer-a', costKobo: 20_000, createdAt: '2026-11-04T00:00:00.000Z' },
    { installerId: 'installer-b', costKobo: 10_000, createdAt: '2026-11-10T00:00:00.000Z' },
    { installerId: 'outside-window', costKobo: 999_999, createdAt: '2026-12-10T00:00:00.000Z' },
    { installerId: 'bad-cost', costKobo: -1, createdAt: '2026-11-04T00:00:00.000Z' }
  ];
  const { metrics } = calculateProductMetrics({ installers, events, aiUsageLog, from: '2026-11-01', to: '2026-12-01', now });
  const metric = metrics.find(item => item.key === 'ai_cost_per_active_installer_month');
  assert.equal(metric.totalKobo, 30_000);
  assert.equal(metric.activeInstallerMonths, 2);
  assert.equal(metric.value, 15_000);
  assert.equal(JSON.stringify(metric).includes('installer-a'), false);
});

test('metrics use null for empty denominators and reject invalid or excessively long windows', () => {
  const { metrics } = calculateProductMetrics({ installers: [], events: [], from: '2026-12-01', to: '2026-12-11', now });
  assert.ok(metrics.every(item => item.value === null));
  assert.throws(() => parseMetricsWindow('2026-02-30', '2026-03-02', now), /valid start and end/);
  assert.throws(() => parseMetricsWindow('2026-01-01', '2027-01-03', now), /one year or less/);
  assert.throws(() => createProductEvent('untrusted_event', now.toISOString()), /Unknown product event/);
});

test('quote metrics distinguish revisions and match acceptance to the sent revision', () => {
  const events = [
    event('quote_sent', '2026-11-02T00:00:00.000Z', 'installer-a', 'project-revised', { quoteRevision: 1 }),
    event('quote_sent', '2026-11-03T00:00:00.000Z', 'installer-a', 'project-revised', { quoteRevision: 2 }),
    event('quote_accepted', '2026-11-04T00:00:00.000Z', 'installer-a', 'project-revised', { quoteRevision: 1 })
  ];
  const { metrics } = calculateProductMetrics({ installers: installers.slice(0, 1), events, from: '2026-11-01', to: '2026-12-01', now });
  const result = Object.fromEntries(metrics.map(item => [item.key, item]));
  assert.equal(result.quotes_per_active_installer.numerator, 2);
  assert.equal(result.quotes_per_active_installer.value, 2);
  assert.equal(result.quote_to_accepted.numerator, 1);
  assert.equal(result.quote_to_accepted.denominator, 2);
  assert.equal(result.quote_to_accepted.value, 0.5);
  assert.equal(events[1].quoteRevision, 2);
  assert.equal(JSON.stringify(events).includes('project-revised'), false, 'revision-aware analytics keep raw project IDs out of events');
});
