const assert = require('node:assert/strict');
const test = require('node:test');
const { recordPayment, reversePayment } = require('../server/commands/record-payment');

test('idempotent payment responses use the same JSON-safe values on the first request and replay', async () => {
  const createdAt = new Date('2026-12-14T17:00:00.000Z');
  const payment = { id: 'payment-1', amount_kobo: '6000', method: 'cash', created_at: createdAt };
  let savedCommand;
  const pool = {
    async connect() {
      return {
        async query(sql, params = []) {
          if (sql === 'BEGIN' || sql === 'COMMIT' || sql === 'ROLLBACK') return { rows: [] };
          if (sql.includes('INSERT INTO "public"."command_log"')) {
            if (savedCommand) return { rows: [] };
            savedCommand = { idempotency_key: params[0], installer_id: params[1], command: 'payment.record', response: null };
            return { rows: [{ idempotency_key: params[0] }] };
          }
          if (sql.includes('SELECT installer_id, command, response FROM "public"."command_log"')) return { rows: [savedCommand] };
          if (sql.includes('SELECT s.id, s.invoice_id')) return { rows: [{ id: 'stage-1', invoice_id: 'invoice-1', installer_id: 'installer-1', invoice_status: 'issued' }] };
          if (sql.includes('INSERT INTO "public"."payments"')) return { rows: [payment] };
          if (sql.includes('SELECT balance_kobo')) return { rows: [{ balance_kobo: '4000' }] };
          if (sql.includes('FROM "public"."stage_balances"')) return { rows: [{ settled: 0, total: 1, paid: '6000' }] };
          if (sql.includes('UPDATE "public"."command_log" SET response')) {
            savedCommand.response = JSON.parse(params[1]);
            return { rows: [] };
          }
          return { rows: [] };
        },
        release() {}
      };
    }
  };
  const input = {
    stageId: 'stage-1', amountKobo: 6000, method: 'cash',
    reference: 'CASH-1', idempotencyKey: 'a942b0a6-62b8-41eb-9f1c-5e15b629bcde'
  };

  const first = await recordPayment(pool, 'installer-1', input);
  const replay = await recordPayment(pool, 'installer-1', input);

  assert.equal(first.payment.created_at, createdAt.toISOString());
  assert.deepEqual(replay, first);
});

test('manual payment command rejects invalid input before opening a transaction', async () => {
  let connections = 0;
  const pool = { async connect() { connections += 1; throw new Error('should not connect'); } };
  const base = { stageId: 'stage', amountKobo: 100, method: 'cash', idempotencyKey: 'a942b0a6-62b8-41eb-9f1c-5e15b629bcde' };
  await assert.rejects(recordPayment(pool, 'installer', { ...base, amountKobo: 0 }), (error) => error.status === 422 && error.code === 'invalid_amount');
  await assert.rejects(recordPayment(pool, 'installer', { ...base, method: 'payment_link' }), (error) => error.status === 422 && error.code === 'invalid_method');
  await assert.rejects(recordPayment(pool, 'installer', { ...base, idempotencyKey: 'not-a-uuid' }), (error) => error.status === 400 && error.code === 'invalid_idempotency_key');
  await assert.rejects(recordPayment(pool, 'installer', { ...base, reference: '  ' }), (error) => error.status === 422 && error.code === 'invalid_reference');
  await assert.rejects(recordPayment(pool, 'installer', { ...base, confirmedBy: 'another-installer' }), (error) => error.status === 422 && error.code === 'unsupported_fields');
  assert.equal(connections, 0);
});

test('payment command validates the schema before opening a transaction', async () => {
  const pool = { async connect() { throw new Error('should not connect'); } };
  await assert.rejects(recordPayment(pool, 'installer', {}, { schema: 'public"--' }), /valid PostgreSQL schema/);
});

test('reversal command validates amount, receipt, note, and idempotency before opening a transaction', async () => {
  let connections = 0;
  const pool = { async connect() { connections += 1; throw new Error('should not connect'); } };
  const base = { paymentId: 'receipt', amountKobo: 100, idempotencyKey: 'a942b0a6-62b8-41eb-9f1c-5e15b629bcde' };
  await assert.rejects(reversePayment(pool, 'installer', { ...base, amountKobo: 0 }), (error) => error.status === 422 && error.code === 'invalid_amount');
  await assert.rejects(reversePayment(pool, 'installer', { ...base, paymentId: '' }), (error) => error.status === 422 && error.code === 'invalid_payment');
  await assert.rejects(reversePayment(pool, 'installer', { ...base, note: 'x'.repeat(501) }), (error) => error.status === 422 && error.code === 'invalid_note');
  await assert.rejects(reversePayment(pool, 'installer', { ...base, idempotencyKey: 'bad' }), (error) => error.status === 400 && error.code === 'invalid_idempotency_key');
  await assert.rejects(reversePayment(pool, 'installer', { ...base, confirmedBy: 'another-installer' }), (error) => error.status === 422 && error.code === 'unsupported_fields');
  assert.equal(connections, 0);
});
