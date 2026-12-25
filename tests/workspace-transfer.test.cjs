'use strict';

const assert = require('node:assert/strict');
const test = require('node:test');
const { readTransfer, recordWorkspaceTransfer } = require('../server/workspace-transfer');

test('confirmation updates the invoice and matching transfer notice once', () => {
  const invoice = { id: 'INV-1', amount: 100, paid: 0, status: 'Unpaid', paymentNotices: [
    { amount: 35.50, reference: ' FROM BANK ', status: 'Needs installer verification' }
  ] };
  const workspace = { invoices: [invoice] };
  const transfer = readTransfer({ amount: 35.5, reference: 'from bank' });
  const result = recordWorkspaceTransfer(workspace, 'INV-1', transfer);
  assert.equal(invoice.paid, 35.5);
  assert.equal(invoice.status, 'Part paid');
  assert.equal(invoice.paymentNotices[0].status, 'Verified and recorded');
  assert.equal(result.index, 0);
  assert.equal(recordWorkspaceTransfer(workspace, 'INV-1', transfer).replay, true);
  assert.equal(invoice.payments.length, 1);
  assert.equal(recordWorkspaceTransfer(workspace, 'INV-1', readTransfer({ amount: 50, reference: 'FROM BANK' })).status, 409);
  assert.equal(recordWorkspaceTransfer(workspace, 'INV-1', readTransfer({ amount: 64.50, reference: 'Remaining' })).invoice.status, 'Paid');
});

test('invalid amounts, excessive payments, mismatched notices and inactive invoices leave balances intact', () => {
  assert.equal(readTransfer({ amount: 1.001, reference: 'ABC' }), null);
  assert.equal(readTransfer({ amount: 1, reference: ' ' }), null);
  assert.equal(readTransfer({ amount: 1, reference: 'ABC', status: 'Paid' }), null);
  const invoice = { id: 'INV-1', amount: 100, paid: 0, status: 'Unpaid', paymentNotices: [
    { amount: 35, reference: 'ABC', status: 'Needs installer verification' }
  ] };
  const workspace = { invoices: [invoice] };
  assert.match(recordWorkspaceTransfer(workspace, 'INV-1', readTransfer({ amount: 25, reference: 'ABC' })).error, /differs/);
  assert.match(recordWorkspaceTransfer(workspace, 'INV-1', readTransfer({ amount: 125, reference: 'XYZ' })).error, /balance/);
  assert.equal(recordWorkspaceTransfer(workspace, 'OTHER-INVOICE', readTransfer({ amount: 1, reference: 'DEF' })).status, 404);
  assert.equal(invoice.paid, 0);
  assert.equal(invoice.payments, undefined);
  invoice.status = 'Revised';
  assert.equal(recordWorkspaceTransfer(workspace, 'INV-1', readTransfer({ amount: 1, reference: 'XYZ' })).status, 404);
});
