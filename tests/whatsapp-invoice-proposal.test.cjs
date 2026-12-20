'use strict';

const assert = require('node:assert/strict');
const test = require('node:test');
const {
  prepareWhatsAppInvoiceProposal,
  redeemWhatsAppInvoiceProposal
} = require('../server/whatsapp-invoice-proposal');

function installerFixture() {
  return {
    id: 'installer-1',
    workspace: {
      projects: [{
        id: 'project-1', name: 'Ajah solar', customer: 'Amina Yusuf', address: 'Ajah',
        status: 'Customer accepted', quoteRevision: 2,
        items: [
          { catalogId: 'panel-1', label: 'Panel', qty: 2, price: 100_000, warrantyYears: 25 },
          { catalogId: 'inverter-1', label: 'Inverter', qty: 1, price: 300_000, warrantyYears: 5 }
        ]
      }],
      invoices: []
    }
  };
}

test('full invoice proposal is bounded to an accepted quote and does not create an invoice', () => {
  const installer = installerFixture();
  const before = structuredClone(installer.workspace);
  const prepared = prepareWhatsAppInvoiceProposal(installer, {
    type: 'prepare_invoice', projectId: 'project-1', invoiceRequest: { kind: 'full', amount: null, stage: null, dueDate: null }
  }, 10_000);

  assert.equal(prepared.proposal.kind, 'invoice_draft');
  assert.equal(prepared.proposal.invoiceKind, 'full');
  assert.equal(prepared.proposal.amount, 500_000);
  assert.equal(prepared.proposal.stage, 'Project invoice');
  assert.equal(prepared.proposal.expiresAt, 10_000 + 15 * 60 * 1000);
  assert.deepEqual(installer.workspace, before, 'preparing an invoice proposal does not change project or invoice data');

  const result = redeemWhatsAppInvoiceProposal(installer, prepared.proposal, 10_001);
  assert.deepEqual(result, {
    kind: 'invoice_draft', projectId: 'project-1', projectName: 'Ajah solar', invoiceKind: 'full',
    amount: 500_000, total: 500_000, remaining: 500_000, stage: 'Project invoice', dueDate: null
  });
  assert.deepEqual(installer.workspace, before, 'redeeming only opens the review draft; it does not issue the invoice');
});

test('staged invoice proposal requires explicit label and amount within the unbilled quote balance', () => {
  const installer = installerFixture();
  installer.workspace.invoices.push({ id: 'INV-1', projectId: 'project-1', amount: 125_000, paid: 25_000, status: 'Part paid' });
  const action = {
    type: 'prepare_invoice', projectId: 'project-1',
    invoiceRequest: { kind: 'staged', amount: 200_000, stage: 'Equipment deposit', dueDate: '2027-01-15' }
  };
  const prepared = prepareWhatsAppInvoiceProposal(installer, action, 20_000);
  assert.equal(prepared.proposal.amount, 200_000);
  assert.equal(prepared.proposal.remaining, 375_000);
  assert.equal(prepared.proposal.dueDate, '2027-01-15');
  assert.equal(redeemWhatsAppInvoiceProposal(installer, prepared.proposal, 20_001).kind, 'invoice_draft');

  assert.equal(prepareWhatsAppInvoiceProposal(installer, {
    ...action, invoiceRequest: { ...action.invoiceRequest, amount: 375_001 }
  }), null, 'a stage cannot exceed the remaining quote value');
  assert.equal(prepareWhatsAppInvoiceProposal(installer, {
    ...action, invoiceRequest: { ...action.invoiceRequest, stage: '  ' }
  }), null, 'a stage label is required');
});

test('invoice proposal redemption rejects stale project, invoice state, and expired proposals', () => {
  const installer = installerFixture();
  const prepared = prepareWhatsAppInvoiceProposal(installer, {
    type: 'prepare_invoice', projectId: 'project-1',
    invoiceRequest: { kind: 'staged', amount: 100_000, stage: 'Deposit', dueDate: null }
  }, 30_000);
  installer.workspace.projects[0].items[0].price += 1;
  assert.deepEqual(redeemWhatsAppInvoiceProposal(installer, prepared.proposal, 30_001), { error: 'stale_invoice' });

  const second = prepareWhatsAppInvoiceProposal(installer, {
    type: 'prepare_invoice', projectId: 'project-1',
    invoiceRequest: { kind: 'staged', amount: 100_000, stage: 'Deposit', dueDate: null }
  }, 40_000);
  installer.workspace.invoices.push({ id: 'INV-2', projectId: 'project-1', amount: 350_000, paid: 0, status: 'Unpaid' });
  assert.deepEqual(redeemWhatsAppInvoiceProposal(installer, second.proposal, 40_001), { error: 'stale_invoice' });

  const third = prepareWhatsAppInvoiceProposal(installer, {
    type: 'prepare_invoice', projectId: 'project-1',
    invoiceRequest: { kind: 'staged', amount: 100_000, stage: 'Deposit', dueDate: null }
  }, 50_000);
  assert.deepEqual(redeemWhatsAppInvoiceProposal(installer, third.proposal, third.proposal.expiresAt), { error: 'expired' });
});

test('full invoice proposal is rejected for unaccepted or already invoiced projects', () => {
  const installer = installerFixture();
  installer.workspace.projects[0].status = 'Survey complete';
  const action = { type: 'prepare_invoice', projectId: 'project-1', invoiceRequest: { kind: 'full', amount: null, stage: null, dueDate: null } };
  assert.equal(prepareWhatsAppInvoiceProposal(installer, action), null);
  installer.workspace.projects[0].status = 'Customer accepted';
  installer.workspace.invoices.push({ id: 'INV-3', projectId: 'project-1', amount: 100_000, paid: 0, status: 'Unpaid' });
  assert.equal(prepareWhatsAppInvoiceProposal(installer, action), null);
});

test('invoice proposals fail closed on malformed quote lines, invoice balances, or full-invoice fields', () => {
  const installer = installerFixture();
  const staged = { type: 'prepare_invoice', projectId: 'project-1', invoiceRequest: { kind: 'staged', amount: 10, stage: 'Deposit', dueDate: null } };
  installer.workspace.projects[0].items[0].qty = -2;
  assert.equal(prepareWhatsAppInvoiceProposal(installer, staged), null);

  installer.workspace.projects[0].items[0].qty = 2;
  installer.workspace.invoices.push({ id: 'INV-BAD', projectId: 'project-1', amount: -1, paid: 0, status: 'Unpaid' });
  assert.equal(prepareWhatsAppInvoiceProposal(installer, staged), null);

  const fullWithInventedStage = {
    type: 'prepare_invoice', projectId: 'project-1',
    invoiceRequest: { kind: 'full', amount: null, stage: 'Deposit', dueDate: null }
  };
  installer.workspace.invoices = [];
  assert.equal(prepareWhatsAppInvoiceProposal(installer, fullWithInventedStage), null);
});
