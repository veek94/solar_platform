const assert = require('node:assert/strict');
const test = require('node:test');
const {
  DEFAULT_PRICING, adminBearerToken, adminTokenMatches, effectivePlan,
  monthlyPlanPrice, parsePlanAssignment, validatePricingConfig
} = require('../server/plan-billing');
const { checkWorkspaceProjectLimit } = require('../server/workspace-plan');

test('pricing config is complete, bounded, and rejects unknown fields', () => {
  assert.deepEqual(validatePricingConfig({ ...DEFAULT_PRICING }), { ...DEFAULT_PRICING });
  assert.throws(() => validatePricingConfig({ ...DEFAULT_PRICING, unexpected: true }), /unsupported/);
  assert.throws(() => validatePricingConfig({ ...DEFAULT_PRICING, pro_monthly_kobo: -1 }), /non-negative/);
  assert.throws(() => validatePricingConfig({ ...DEFAULT_PRICING, payment_fee_bps: 10001 }), /must not exceed/);
});

test('the free project limit uses the same validated pricing value as the public price config', () => {
  const four = [1, 2, 3, 4].map(id => ({ id: `project-${id}`, status: 'Quote ready' }));
  const threeProjectPrice = { ...DEFAULT_PRICING, free_max_active_projects: 4 };
  assert.equal(checkWorkspaceProjectLimit('free', four.slice(0, 3), four, threeProjectPrice).allowed, true);
  assert.equal(checkWorkspaceProjectLimit('free', four, [...four, { id: 'project-5', status: 'Quote ready' }], threeProjectPrice).allowed, false);
});

test('manual plan assignments require valid complete fields and reject client-controlled extras', () => {
  assert.deepEqual(parsePlanAssignment({ plan: 'free', paidThrough: null }), {
    plan: 'free', paidThrough: null, foundingPriceKobo: null, foundingPriceUntil: null
  });
  assert.deepEqual(parsePlanAssignment({ plan: 'pro', paidThrough: '2027-01-31' }), {
    plan: 'pro', paidThrough: '2027-01-31', foundingPriceKobo: null, foundingPriceUntil: null
  });
  assert.deepEqual(parsePlanAssignment({ plan: 'founding', paidThrough: '2027-01-31', foundingPriceKobo: 1200000, foundingPriceUntil: '2027-12-31' }), {
    plan: 'founding', paidThrough: '2027-01-31', foundingPriceKobo: 1200000, foundingPriceUntil: '2027-12-31'
  });
  assert.throws(() => parsePlanAssignment({ plan: 'pro', paidThrough: '2027-02-30' }), /valid calendar date/);
  assert.throws(() => parsePlanAssignment({ plan: 'pro', paidThrough: '2027-01-31', isPaid: true }), /unsupported fields/);
  assert.throws(() => parsePlanAssignment({ plan: 'founding', paidThrough: '2027-01-31' }), /require/);
});

test('expired or missing Pro payment dates downgrade new-work behavior without erasing plan data', () => {
  assert.equal(effectivePlan('pro', '2026-12-09', '2026-12-10'), 'free');
  assert.equal(effectivePlan('pro', null, '2026-12-10'), 'free');
  assert.equal(effectivePlan('pro', '2026-12-10', '2026-12-10'), 'pro');
  assert.equal(effectivePlan('founding', null, '2026-12-10'), 'founding');
});

test('founding plan price lock applies through its inclusive end date', () => {
  const pricing = { ...DEFAULT_PRICING };
  const installer = { plan: 'founding', foundingPriceKobo: 1200000, foundingPriceUntil: '2026-12-10' };
  assert.equal(monthlyPlanPrice(installer, pricing, '2026-12-10'), 1200000);
  assert.equal(monthlyPlanPrice(installer, pricing, '2026-12-11'), pricing.pro_monthly_kobo);
});

test('admin bearer credential comparison is constant length and requires a strong configured token', () => {
  const token = 'a'.repeat(40);
  assert.equal(adminTokenMatches(token, token), true);
  assert.equal(adminTokenMatches(token, 'different'), false);
  assert.equal(adminTokenMatches('short', token), false);
  assert.equal(adminBearerToken({ headers: { authorization: `Bearer ${token}` } }), token);
  assert.equal(adminBearerToken({ headers: { authorization: token } }), '');
});
