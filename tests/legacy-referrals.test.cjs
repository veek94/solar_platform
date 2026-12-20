'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const {
  analyzeLegacyReferrals,
  assertReferralRowsMatch,
  backfillLegacyReferrals,
  buildLegacyReferralRows,
  verifyLegacyReferrals
} = require('../server/db/legacy-referrals');

const referrerId = '2a8db0b4-d301-41d8-a42e-cc86095c24ce';
const referredId = '99d82c72-7511-47aa-a2fc-0b078baddd2b';
const referralId = '6a0c31d5-a43d-4900-93f5-c0f136e47aa6';
const store = {
  installers: [{ id: referrerId }, { id: referredId }],
  referrals: [{ id: referralId, referrerId, referredId, createdAt: '2026-12-20T10:00:00.000Z', creditedAt: '2026-12-22T12:30:00.000Z' }]
};

class FakeClient {
  constructor({ installers = store.installers.map(item => item.id), rows = [], failInsert = false } = {}) {
    this.installers = installers;
    this.rows = structuredClone(rows);
    this.failInsert = failInsert;
    this.queries = [];
    this.released = false;
  }

  async query(sql, values = []) {
    this.queries.push({ sql, values });
    if (sql.includes('FROM "test"."installers"')) {
      return { rows: this.installers.filter(id => values[0].includes(id)).map(id => ({ id })), rowCount: this.installers.length };
    }
    if (sql.includes('FROM "test"."referrals"')) {
      return { rows: structuredClone(this.rows), rowCount: this.rows.length };
    }
    if (sql.includes('INSERT INTO "test"."referrals"')) {
      if (this.failInsert) throw new Error('simulated referral insert failure');
      const [id, referrer_id, referred_id, created_at, credited_at] = values;
      if (!this.rows.some(row => row.id === id)) this.rows.push({ id, referrer_id, referred_id, created_at: new Date(created_at), credited_at: credited_at == null ? null : new Date(credited_at) });
      return { rows: [], rowCount: 1 };
    }
    return { rows: [], rowCount: 1 };
  }

  release() { this.released = true; }
}

function fakePool(options) {
  const client = new FakeClient(options);
  return { client, pool: { async connect() { return client; } } };
}

test('referral preflight preserves a valid cross-installer relationship and reward timestamp', () => {
  assert.deepEqual(analyzeLegacyReferrals(store), { readyForMapping: true, count: 1, blockers: [] });
  assert.deepEqual(buildLegacyReferralRows(store), [{
    id: referralId,
    referrer_id: referrerId,
    referred_id: referredId,
    created_at: '2026-12-20T10:00:00.000Z',
    credited_at: '2026-12-22T12:30:00.000Z'
  }]);
});

test('referral preflight fails closed for missing accounts, self-referrals, duplicates, and invalid dates', () => {
  const invalid = structuredClone(store);
  invalid.referrals = [
    { id: referralId, referrerId, referredId: referrerId, createdAt: store.referrals[0].createdAt, creditedAt: null },
    { ...store.referrals[0], referrerId: '8aa2ed3c-601f-4934-bd17-afb9dad0f753', referredId: referrerId, createdAt: 'bad' }
  ];
  const report = analyzeLegacyReferrals(invalid);
  assert.equal(report.readyForMapping, false);
  assert.deepEqual(new Set(report.blockers.map(item => item.code)), new Set([
    'duplicate_id', 'duplicate_referred_installer', 'self_referral', 'missing_referrer', 'invalid_created_at'
  ]));
  assert.throws(() => buildLegacyReferralRows(invalid), /not safe to map/);
  assert.equal(analyzeLegacyReferrals({ installers: store.installers, referrals: 'bad' }).readyForMapping, false);
});

test('transactional referral backfill writes once and verifies an idempotent retry', async () => {
  const { pool, client } = fakePool();
  const first = await backfillLegacyReferrals({ pool, ...store, schema: 'test' });
  const second = await backfillLegacyReferrals({ pool, ...store, schema: 'test' });
  assert.deepEqual(first, { verified: true, referralCount: 1, readOnly: false });
  assert.deepEqual(second, first);
  assert.equal(client.rows.length, 1);
  assert.equal(client.rows[0].referrer_id, referrerId);
  assert.equal(client.rows[0].referred_id, referredId);
  assert.equal(client.rows[0].credited_at.toISOString(), '2026-12-22T12:30:00.000Z');
  assert.equal(client.queries.filter(query => query.sql.includes('INSERT INTO "test"."referrals"')).length, 1);
  assert.ok(client.queries.some(query => query.sql.includes('LOCK TABLE "test"."referrals"')));
  assert.equal(client.queries.at(-1).sql, 'COMMIT');
  assert.equal(client.released, true);
});

test('referral backfill and verification reject missing installer rows and conflicting stored data', async () => {
  const missing = fakePool({ installers: [referrerId] });
  await assert.rejects(backfillLegacyReferrals({ pool: missing.pool, ...store, schema: 'test' }), /requires every installer/);
  assert.ok(missing.client.queries.some(query => query.sql === 'ROLLBACK'));

  const conflict = fakePool({ rows: [{
    id: referralId, referrer_id: referredId, referred_id: referrerId,
    created_at: new Date('2026-12-20T10:00:00.000Z'), credited_at: new Date('2026-12-22T12:30:00.000Z')
  }] });
  await assert.rejects(backfillLegacyReferrals({ pool: conflict.pool, ...store, schema: 'test' }), /differ from the verified snapshot/);
  assert.ok(conflict.client.queries.some(query => query.sql === 'ROLLBACK'));

  const readOnly = fakePool({ rows: conflict.client.rows });
  await assert.rejects(verifyLegacyReferrals({ pool: readOnly.pool, ...store, schema: 'test' }), /differ from the verified snapshot/);
  assert.equal(readOnly.client.queries[0].sql, 'BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY');
  assert.ok(readOnly.client.queries.some(query => query.sql === 'ROLLBACK'));
  assert.ok(readOnly.client.queries.every(query => !query.sql.includes(' FOR UPDATE')));
});

test('referral reconciliation rejects unrelated extra rows outside the source snapshot', async () => {
  const extra = fakePool({ rows: [{
    id: referralId,
    referrer_id: referrerId,
    referred_id: referredId,
    created_at: new Date('2026-12-20T10:00:00.000Z'),
    credited_at: new Date('2026-12-22T12:30:00.000Z')
  }, {
    id: '1b2a67c1-7c6e-4e5f-9e88-9b18d36db1d9',
    referrer_id: '5c2975f1-d3dd-4e69-9d9e-63d132297849',
    referred_id: 'ddaa2773-980e-4792-b4c5-e1ca57fa84e2',
    created_at: new Date('2026-12-19T10:00:00.000Z'),
    credited_at: null
  }] });
  await assert.rejects(verifyLegacyReferrals({ pool: extra.pool, ...store, schema: 'test' }), /row count does not match/);
  assert.equal(extra.client.queries[0].sql, 'BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY');
  assert.ok(extra.client.queries.every(query => !/^LOCK TABLE/.test(query.sql)));
});

test('referral backfill rolls back when the write fails and comparison rejects dropped rows', async () => {
  const failed = fakePool({ failInsert: true });
  await assert.rejects(backfillLegacyReferrals({ pool: failed.pool, ...store, schema: 'test' }), /simulated referral insert failure/);
  assert.ok(failed.client.queries.some(query => query.sql === 'ROLLBACK'));

  assert.throws(() => assertReferralRowsMatch([], buildLegacyReferralRows(store)), /row count does not match/);
});
