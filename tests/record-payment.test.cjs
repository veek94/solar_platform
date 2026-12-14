const assert = require('node:assert/strict');
const test = require('node:test');
const { recordPayment, reversePayment } = require('../server/commands/record-payment');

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
