const assert = require('node:assert/strict');
const test = require('node:test');
const { resolveTransferNotice } = require('../server/commands/resolve-notice');

const installerId = '11111111-1111-4111-8111-111111111111';
const noticeId = '22222222-2222-4222-8222-222222222222';
const projectId = '33333333-3333-4333-8333-333333333333';
const stageId = '44444444-4444-4444-8444-444444444444';
const idempotencyKey = '55555555-5555-4555-8555-555555555555';

class FakePool {
  constructor(decision = 'accepted') { this.queries = []; this.decision = decision; }
  async connect() {
    return {
      query: async (sql, params = []) => {
        this.queries.push({ sql, params });
        if (sql.includes('INSERT INTO "public"."command_log"')) return { rows: [{ idempotency_key: params[0] }] };
        if (sql.includes('FROM "public"."notices" n JOIN')) return { rows: [{
          id: noticeId, project_id: projectId, owned_project_id: projectId, installer_id: installerId,
          stage_id: stageId, amount_kobo: '6000', reference: 'BANK-REF-1', status: 'pending'
        }] };
        if (sql.includes('FROM "public"."invoice_stages" s JOIN "public"."invoices"')) {
          return sql.includes('WHERE s.id = $1 AND i.project_id = $2') ? { rows: [{ id: stageId }] } : { rows: [{ id: stageId, invoice_id: 'invoice-1', installer_id: installerId, invoice_status: 'issued' }] };
        }
        if (sql.includes('INSERT INTO "public"."payments"')) return { rows: [{ id: 'payment-1', kind: 'receipt', amount_kobo: '6000', method: 'manual_transfer' }] };
        if (sql.includes('SELECT balance_kobo')) return { rows: [{ balance_kobo: '4000' }] };
        if (sql.includes('FROM "public"."stage_balances"')) return { rows: [{ settled: 0, total: 2, paid: '6000' }] };
        if (sql.includes('UPDATE "public"."notices"')) return { rows: [{ id: noticeId, status: params[1], payment_id: params[2] }] };
        return { rows: [] };
      },
      release() {}
    };
  }
}

test('accepting a transfer notice records its receipt and resolves the notice in one transaction', async () => {
  const pool = new FakePool();
  const response = await resolveTransferNotice(pool, installerId, { noticeId, decision: 'accepted', idempotencyKey });
  assert.equal(response.notice.status, 'accepted');
  assert.equal(response.notice.payment_id, 'payment-1');
  assert.equal(response.payment.id, 'payment-1');
  assert.equal(response.balanceKobo, 4000);
  assert.ok(pool.queries.some(({ sql }) => sql.includes('INSERT INTO "public"."payments"')));
  assert.ok(pool.queries.some(({ sql }) => sql.includes('UPDATE "public"."notices" SET status')));
  assert.ok(pool.queries.some(({ sql }) => sql === 'COMMIT'));
});

test('rejecting a transfer notice never writes a payment', async () => {
  const pool = new FakePool('rejected');
  const response = await resolveTransferNotice(pool, installerId, { noticeId, decision: 'rejected', idempotencyKey });
  assert.equal(response.notice.status, 'rejected');
  assert.equal(response.notice.payment_id, null);
  assert.equal(pool.queries.some(({ sql }) => /payments/i.test(sql)), false);
});

test('invalid transfer notice decisions fail before opening a database connection', async () => {
  const pool = { connect: async () => { throw new Error('unexpected database connection'); } };
  await assert.rejects(resolveTransferNotice(pool, installerId, { noticeId, decision: 'paid', idempotencyKey }), (error) => error.status === 422);
  await assert.rejects(resolveTransferNotice(pool, installerId, { noticeId, decision: 'accepted', idempotencyKey, paymentId: 'client-controlled' }), (error) => error.status === 422 && error.code === 'unsupported_fields');
  await assert.rejects(resolveTransferNotice(pool, installerId, { noticeId, decision: 'accepted', idempotencyKey: 'bad' }), (error) => error.status === 400);
});
