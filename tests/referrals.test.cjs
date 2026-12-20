const assert = require('node:assert/strict');
const test = require('node:test');
const {
  normalizeReferralCode,
  generateReferralCode,
  registerReferral,
  referralPlanCredit,
  grantReferralForFirstQuote,
  publicReferralSummary
} = require('../server/referrals');

test('referral codes normalize safely and generated codes are unique', () => {
  assert.equal(normalizeReferralCode(' sw-abc123 '), 'SW-ABC123');
  assert.throws(() => normalizeReferralCode('x'), /valid referral code/);
  assert.throws(() => normalizeReferralCode(123), /must be text/);
  const installers = [{ referralCode: 'SW-000000000001' }];
  let call = 0;
  const next = generateReferralCode(installers, () => Buffer.from([0, 0, 0, 0, 0, ++call]));
  assert.equal(next, 'SW-000000000002');
});

test('signup assigns a private code and records valid referral attribution only once', () => {
  const referrer = { id: 'installer-referrer', email: 'referrer@example.test', referralCode: 'SW-ABC123', plan: 'free' };
  const data = { installers: [referrer], referrals: [] };
  const referred = { id: 'installer-referred', email: 'new@example.test', plan: 'free' };
  const result = registerReferral(data, referred, 'sw-abc123', Date.parse('2026-12-20T12:00:00.000Z'));
  assert.match(result.referralCode, /^SW-[A-F0-9]{12}$/);
  assert.equal(data.referrals.length, 1);
  assert.equal(data.referrals[0].referrerId, referrer.id);
  assert.equal(data.referrals[0].referredId, referred.id);
  assert.equal(data.referrals[0].creditedAt, null);
  assert.throws(() => registerReferral(data, { id: 'installer-self', email: referrer.email }, referrer.referralCode), /own referral code/);
  assert.throws(() => registerReferral(data, { id: 'installer-invalid', email: 'invalid@example.test' }, 'SW-NOTFOUND'), /not found/);
});

test('first priced quote grants both accounts 30 days and cannot be credited twice', () => {
  const data = {
    installers: [
      { id: 'referrer', plan: 'free', version: 1 },
      { id: 'referred', plan: 'pro', paidThrough: '2027-01-15', version: 2 }
    ],
    referrals: [{ id: 'referral-1', referrerId: 'referrer', referredId: 'referred', createdAt: '2026-12-20T00:00:00.000Z', creditedAt: null }]
  };
  const grants = grantReferralForFirstQuote(data, 'referred', Date.parse('2026-12-20T12:00:00.000Z'));
  assert.equal(grants.length, 2);
  assert.deepEqual(data.installers.map(item => item.plan), ['pro', 'pro']);
  assert.deepEqual(data.installers.map(item => item.paidThrough), ['2027-01-19', '2027-02-14']);
  assert.equal(data.referrals[0].creditedAt, '2026-12-20T12:00:00.000Z');
  assert.deepEqual(grantReferralForFirstQuote(data, 'referred', Date.parse('2026-12-21T12:00:00.000Z')), []);
  assert.equal(referralPlanCredit({ plan: 'free' }, '2026-12-20').paidThrough, '2027-01-19');
});

test('referral summaries expose counts and dates without referred account identity', () => {
  const summary = publicReferralSummary({ id: 'referrer', referralCode: 'SW-ABC123' }, [
    { id: '1', referrerId: 'referrer', referredId: 'private-installer', createdAt: '2026-12-20T00:00:00Z', creditedAt: null }
  ]);
  assert.deepEqual(summary, {
    code: 'SW-ABC123', total: 1, credited: 0,
    referrals: [{ createdAt: '2026-12-20T00:00:00Z', creditedAt: null }]
  });
  assert.equal(JSON.stringify(summary).includes('private-installer'), false);
});
