const test = require('node:test');
const assert = require('node:assert/strict');
const { accountOverview, trafficOverview } = require('../server/platform-operations');
const { createProductEvent } = require('../server/product-metrics');
const { validatePublicEvent } = require('../server/landing-config');

const now = new Date('2026-12-10T12:00:00Z');
const window = { from: '2026-12-01', to: '2026-12-11', now };
test('owner account view counts registrations, filters, and omits private workspace data', () => {
  const installers = [
    { id: 'a', name: 'Ada', email: 'ada@example.test', plan: 'pro', paidThrough: '2027-01-01',
      createdAt: '2026-12-02T00:00:00Z', businessProfile: { businessName: 'Solar A', invoicePaymentDetails: { accountNumber: 'secret-bank' } },
      workspace: { projects: [{ customer: 'secret-customer' }], invoices: [{}] }, passwordHash: 'secret-password' },
    { id: 'b', name: 'Bola', email: 'bola@example.test', plan: 'pro', paidThrough: '2026-11-01', createdAt: '2026-11-02T00:00:00Z' }
  ];
  const events = [createProductEvent('login', '2026-12-09T00:00:00Z', { installerId: 'a' })];
  const result = accountOverview({ ...window, installers, events });
  assert.deepEqual(result.counts, { total: 2, registered: 1, free: 1, paid: 1 });
  assert.equal(result.accounts[0].lastActivity, 'login');
  assert.equal(result.accounts[0].projects, 1);
  assert.equal(result.accounts[0].invoices, 1);
  assert.equal(result.accounts[1].lastActivityAt, null);
  assert.doesNotMatch(JSON.stringify(result), /secret-bank|secret-customer|secret-password|passwordHash/);
  assert.equal(accountOverview({ ...window, installers, events, query: 'solar a', recentOnly: true }).matched, 1);
  assert.equal(accountOverview({ ...window, installers, events, plan: 'free' }).accounts[0].name, 'Bola');
  assert.throws(() => accountOverview({ ...window, installers, page: -1 }));
  const many = Array.from({ length: 31 }, (_, i) => ({ id: String(i), email: i + '@example.test' }));
  assert.equal(accountOverview({ ...window, installers: many, page: 2 }).accounts.length, 6);
});

test('traffic counts views and only retains allowlisted source categories', () => {
  assert.equal(validatePublicEvent({ name: 'landing_view', source: 'search' }), 'landing_view');
  assert.throws(() => validatePublicEvent({ name: 'landing_view', source: 'https://example.test/?email=x' }));
  assert.throws(() => validatePublicEvent({ name: 'cta_start_free', source: 'search' }));
  const events = [
    createProductEvent('landing_view', '2026-12-02T00:00:00Z', { source: 'search' }),
    createProductEvent('landing_view', '2026-12-03T00:00:00Z', { source: 'secret-url' }),
    createProductEvent('cta_start_free', '2026-12-03T00:00:00Z'),
    createProductEvent('landing_view', '2026-11-01T00:00:00Z', { source: 'social' })
  ];
  const result = trafficOverview({ ...window, events });
  assert.equal(result.counts.views, 2);
  assert.equal(result.counts.startClicks, 1);
  assert.equal(result.sources.search, 1);
  assert.equal(result.sources.unknown, 1);
  assert.equal(result.buckets.reduce((sum, bucket) => sum + bucket.views, 0), 2);
  assert.doesNotMatch(JSON.stringify(events), /secret-url/);
});
