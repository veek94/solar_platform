'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { buildLegacyFinancialRows } = require('../server/db/legacy-financial-rows');
const { deterministicLegacyUuid } = require('../server/db/legacy-ids');

const installerId = '2a8db0b4-d301-41d8-a42e-cc86095c24ce';

function workspace() {
  return {
    projects: [{
      id: 'project-1', name: 'Home system', customer: 'Customer', status: 'Quote ready',
      created: '2026-12-01', design: { inverter: 1, battery: 5 },
      items: [{ label: 'Battery', catalogId: 'catalog-1', qty: 1, price: 1000, cost: 700 }]
    }],
    invoices: [{
      id: 'invoice-1', projectId: 'project-1', status: 'Paid', amount: 1000, paid: 1000,
      due: '2026-12-15', stage: 'Deposit', items: [{ label: 'Battery', catalogId: 'catalog-1', qty: 1, price: 1000, cost: 700 }],
      payments: [{ amount: 1000, method: 'manual_transfer', reference: 'TRANSFER-1', date: '2026-12-04', note: 'Confirmed by installer' }]
    }]
  };
}

test('financial mapper creates project quote and invoice snapshots with stable tenant IDs', () => {
  const source = workspace();
  const original = structuredClone(source);
  const catalogIds = new Map([['catalog-1', deterministicLegacyUuid(installerId, 'catalog_item', 'catalog-1')]]);
  const rows = buildLegacyFinancialRows(installerId, source, { catalogIds });
  assert.deepEqual(source, original);
  assert.equal(rows.quotes.length, 2);
  assert.equal(rows.quoteVersions.length, 2);
  assert.equal(rows.quoteLines.length, 2);
  assert.equal(rows.invoices.length, 1);
  assert.equal(rows.invoiceStages.length, 1);
  assert.equal(rows.payments.length, 1);
  assert.equal(rows.quoteLines[0].catalog_item_id, catalogIds.get('catalog-1'));
  assert.equal(rows.quoteVersions[0].total_kobo, 100000);
  assert.equal(rows.quoteVersions[0].cost_total_kobo, 70000);
  assert.equal(rows.invoices[0].total_kobo, 100000);
  assert.equal(rows.invoices[0].issued_at, null);
  assert.equal(rows.invoiceStages[0].reference_code, null);
  assert.equal(rows.payments[0].amount_kobo, 100000);
  assert.equal(rows.payments[0].confirmed_by, installerId);
  assert.equal(rows.payments[0].created_at, '2026-12-04T00:00:00.000Z');
  assert.equal(rows.payments[0].reference, 'TRANSFER-1');
});

test('invoice revision mapping keeps the supersession chain and counts carried-forward receipts once', () => {
  const source = workspace();
  const original = source.invoices[0];
  original.status = 'Revised';
  original.paid = 100;
  original.payments[0].amount = 100;
  original.replacedBy = 'invoice-2';
  const replacement = {
    ...structuredClone(original),
    id: 'invoice-2', revision: 2, replaces: original.id, replacedBy: null,
    status: 'Part paid', amount: 1200, paid: 300,
    items: [{ label: 'Updated battery', qty: 1, price: 1200, cost: 800 }],
    payments: [...structuredClone(original.payments), { amount: 200, method: 'manual_transfer', reference: 'TRANSFER-2', date: '2026-12-05' }]
  };
  source.invoices.push(replacement);
  const rows = buildLegacyFinancialRows(installerId, source);
  assert.equal(rows.quotes.length, 2);
  assert.equal(rows.quoteVersions.length, 3);
  assert.deepEqual(rows.quoteVersions.slice(1).map(row => row.version), [1, 2]);
  assert.equal(rows.quoteVersions[2].supersedes_id, rows.quoteVersions[1].id);
  assert.equal(rows.invoices[0].status, 'void');
  assert.equal(rows.invoices[0].supersedes_id, null);
  assert.equal(rows.invoices[1].status, 'partial');
  assert.equal(rows.invoices[1].supersedes_id, rows.invoices[0].id);
  assert.equal(rows.payments.length, 2);
  assert.equal(rows.payments.reduce((sum, payment) => sum + payment.amount_kobo, 0), 30000);
  assert.ok(rows.payments.every(payment => payment.stage_id === rows.invoiceStages[1].id));
});

test('project quote revisions retain prior lines, dates, budget options and acceptance evidence', () => {
  const source = workspace();
  const project = source.projects[0];
  project.revisions = [{
    revision: 1,
    items: [{ label: 'Earlier battery', catalogId: 'catalog-1', qty: 1, price: 900, cost: 650 }],
    total: 900,
    savedAt: '2026-12-02T10:00:00.000Z',
    reason: 'Installer edited quotation'
  }];
  project.quoteRevision = 2;
  project.items = [{ label: 'Current battery', catalogId: 'catalog-1', qty: 1, price: 1000, cost: 700 }];
  project.budgetOffers = [{ id: 'budget-1', title: 'Essential', description: 'Smaller panel option', amount: 850 }];
  project.validity = '14 days';
  project.customerAcceptedAt = '2026-12-03T10:00:00.000Z';
  const rows = buildLegacyFinancialRows(installerId, source);
  const projectVersions = rows.quoteVersions.filter(row => row.quote_id === rows.quotes[0].id);
  assert.equal(projectVersions.length, 2);
  assert.deepEqual(projectVersions.map(row => row.version), [1, 2]);
  assert.equal(projectVersions[1].supersedes_id, projectVersions[0].id);
  assert.equal(projectVersions[0].total_kobo, 90000);
  assert.equal(projectVersions[1].total_kobo, 100000);
  assert.equal(projectVersions[1].accepted_at, project.customerAcceptedAt);
  assert.equal(projectVersions[1].validity, '14 days');
  assert.deepEqual(projectVersions[1].budget_options[0], { id: 'budget-1', title: 'Essential', description: 'Smaller panel option', amount_kobo: 85000 });
  assert.equal(rows.quoteLines.filter(line => projectVersions.some(version => version.id === line.quote_version_id)).length, 2);
});

test('financial mapper rejects unreconciled totals and invalid invoice chains', () => {
  const badTotal = workspace();
  badTotal.invoices[0].amount = 999;
  assert.throws(() => buildLegacyFinancialRows(installerId, badTotal), /do not reconcile/);

  const brokenChain = workspace();
  brokenChain.invoices[0].replaces = 'missing-invoice';
  assert.throws(() => buildLegacyFinancialRows(installerId, brokenChain), /revision chain/);
});
