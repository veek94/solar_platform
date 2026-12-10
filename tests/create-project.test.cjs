const assert = require('node:assert/strict');
const test = require('node:test');
const { createProject } = require('../server/commands/create-project');

const valid = {
  customerId: '22222222-2222-4222-8222-222222222222',
  title: 'Solar installation',
  idempotencyKey: '33333333-3333-4333-8333-333333333333'
};

test('project creation rejects invalid identity, unsupported client-controlled fields, and invalid survey mode before connecting', async () => {
  const pool = { connect: async () => { throw new Error('unexpected database connection'); } };
  await assert.rejects(createProject(pool, 'bad', valid), (error) => error.status === 401);
  await assert.rejects(createProject(pool, '11111111-1111-4111-8111-111111111111', { ...valid, totalKobo: 1 }), (error) => error.status === 422 && error.code === 'unsupported_fields');
  await assert.rejects(createProject(pool, '11111111-1111-4111-8111-111111111111', { ...valid, loadMode: 'client-sized' }), (error) => error.status === 422 && error.code === 'invalid_load_mode');
  await assert.rejects(createProject(pool, '11111111-1111-4111-8111-111111111111', { ...valid, idempotencyKey: 'bad' }), (error) => error.status === 400);
});
