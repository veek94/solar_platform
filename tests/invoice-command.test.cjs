const assert = require('node:assert/strict');
const test = require('node:test');
const { createInvoice, validDate } = require('../server/commands/create-invoice');

test('due dates require a real ISO calendar date', () => {
  assert.equal(validDate('2028-02-29'), true);
  assert.equal(validDate('2027-02-29'), false);
  assert.equal(validDate('2026-13-01'), false);
  assert.equal(validDate('01/12/2026'), false);
});

test('invoice command validates accepted quote, stage totals, amounts, and idempotency without connecting', async () => {
  let connections = 0;
  const pool = { async connect() { connections += 1; throw new Error('should not connect'); } };
  const base = {
    quoteVersionId: 'quote-version',
    stages: [{ label: 'Deposit', amountKobo: 50, dueDate: '2026-12-10' }],
    idempotencyKey: 'a942b0a6-62b8-41eb-9f1c-5e15b629bcde'
  };
  await assert.rejects(createInvoice(pool, 'installer', { ...base, stages: [] }), (error) => error.status === 422 && error.code === 'invalid_stages');
  await assert.rejects(createInvoice(pool, 'installer', { ...base, stages: [{ ...base.stages[0], amountKobo: 0 }] }), (error) => error.status === 422 && error.code === 'invalid_stage_amount');
  await assert.rejects(createInvoice(pool, 'installer', { ...base, stages: [{ ...base.stages[0], dueDate: '2026-02-30' }] }), (error) => error.status === 422 && error.code === 'invalid_due_date');
  await assert.rejects(createInvoice(pool, 'installer', { ...base, totalKobo: 1 }), (error) => error.status === 422 && error.code === 'unsupported_fields');
  await assert.rejects(createInvoice(pool, 'installer', { ...base, stages: [{ ...base.stages[0], costKobo: 1 }] }), (error) => error.status === 422 && error.code === 'unsupported_fields');
  await assert.rejects(createInvoice(pool, 'installer', { ...base, idempotencyKey: 'bad' }), (error) => error.status === 400 && error.code === 'invalid_idempotency_key');
  await assert.rejects(createInvoice(pool, 'installer', base, { schema: 'bad"--' }), /valid PostgreSQL schema/);
  assert.equal(connections, 0);
});
