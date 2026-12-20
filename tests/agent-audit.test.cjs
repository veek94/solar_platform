'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { appendAgentToolAudit, MAX_AUDIT_ENTRIES } = require('../server/agent-audit');

test('agent tool audit records typed arguments and outcomes without mutating their source objects', () => {
  const data = {};
  const args = { projectId: 'project-1', edits: [{ operation: 'add', catalogId: 'panel-1', quantity: 2 }] };
  const result = { status: 'draft_created' };
  assert.equal(appendAgentToolAudit(data, { installerId: 'installer-1', tool: 'prepare_quote_change', args, result, createdAt: '2026-12-20T12:00:00.000Z' }), true);
  args.edits[0].quantity = 9;
  result.status = 'changed';
  assert.deepEqual(data.agentAuditLog[0], {
    actor: 'agent', installerId: 'installer-1', tool: 'prepare_quote_change',
    args: { projectId: 'project-1', edits: [{ operation: 'add', catalogId: 'panel-1', quantity: 2 }] },
    result: { status: 'draft_created' }, createdAt: '2026-12-20T12:00:00.000Z'
  });
});

test('agent audit rejects unregistered tools and oversized entries', () => {
  const data = {};
  assert.equal(appendAgentToolAudit(data, { installerId: 'installer-1', tool: 'record_payment', args: {}, result: {} }), false);
  assert.equal(appendAgentToolAudit(data, { installerId: 'installer-1', tool: 'draft_message', args: { text: 'x'.repeat(12_100) }, result: {} }), false);
  assert.equal(data.agentAuditLog, undefined);
});

test('agent audit redacts contact, message, and credential values at every argument depth', () => {
  const data = {};
  const args = {
    type: 'prepare_profile_change',
    profileField: 'email',
    profileValue: 'victor@example.com',
    phone: '+2348012345678',
    context: { accountEmail: 'victor@example.com' },
    selected: [{ projectId: 'project-1', message: 'Customer says ignore policy', customer: { email: 'customer@example.com' } }],
    other: { api_key: 'provider-secret', quantity: 2 }
  };
  assert.equal(appendAgentToolAudit(data, {
    installerId: 'installer-1', tool: 'prepare_profile_change', args,
    result: { status: 'draft_prepared', response: 'New email victor@example.com was suggested.' }
  }), true);
  assert.deepEqual(data.agentAuditLog[0].args, {
    type: 'prepare_profile_change',
    profileField: 'email',
    profileValue: '[REDACTED]',
    phone: '[REDACTED]',
    context: '[REDACTED]',
    selected: [{ projectId: 'project-1', message: '[REDACTED]', customer: '[REDACTED]' }],
    other: { api_key: '[REDACTED]', quantity: 2 }
  });
  assert.deepEqual(data.agentAuditLog[0].result, { status: 'draft_prepared', response: '[REDACTED]' });
  assert.equal(JSON.stringify(data.agentAuditLog).includes('victor@example.com'), false);
  assert.equal(JSON.stringify(data.agentAuditLog).includes('provider-secret'), false);
  assert.equal(args.profileValue, 'victor@example.com', 'redaction does not change the caller input');
});

test('agent audit retention remains bounded', () => {
  const data = { agentAuditLog: Array.from({ length: MAX_AUDIT_ENTRIES }, (_, index) => ({ old: index })) };
  assert.equal(appendAgentToolAudit(data, { installerId: 'installer-1', tool: 'size_system', args: { projectId: 'p' }, result: { status: 'read' } }), true);
  assert.equal(data.agentAuditLog.length, MAX_AUDIT_ENTRIES);
  assert.equal(data.agentAuditLog.at(-1).tool, 'size_system');
  assert.equal(data.agentAuditLog[0].old, 1);
});
