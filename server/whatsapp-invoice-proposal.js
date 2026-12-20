'use strict';

const { createHash } = require('node:crypto');

const proposalLifetimeMs = 15 * 60 * 1000;
const invoiceEligibleStatuses = new Set(['customer accepted', 'in progress', 'completed']);

function invoiceTotal(project) {
  if (!Array.isArray(project?.items) || project.items.length === 0) return 0;
  let total = 0;
  for (const item of project.items) {
    const qty = Number(item?.qty);
    const price = Number(item?.price);
    if (!Number.isFinite(qty) || qty <= 0 || !Number.isFinite(price) || price < 0 || price > 1_000_000_000_000) return 0;
    total += qty * price;
    if (!Number.isFinite(total) || total > 1_000_000_000_000) return 0;
  }
  return total > 0 ? total : 0;
}

function activeProjectInvoices(workspace, projectId) {
  return (Array.isArray(workspace?.invoices) ? workspace.invoices : [])
    .filter(invoice => invoice?.projectId === projectId && !invoice.replacedBy && !invoice.closedAt && invoice.status !== 'Revised');
}

function projectInvoiceFingerprint(project, invoices) {
  const quote = {
    id: project.id,
    name: String(project.name || ''),
    customer: String(project.customer || project.customerName || ''),
    address: String(project.address || ''),
    status: String(project.status || ''),
    quoteRevision: Number(project.quoteRevision) || 1,
    items: (Array.isArray(project.items) ? project.items : []).map(item => ({
      catalogId: item?.catalogId || null,
      label: String(item?.label || ''),
      qty: Number(item?.qty) || 0,
      price: Number(item?.price) || 0,
      warrantyYears: item?.warrantyYears ?? null
    }))
  };
  const invoiceState = invoices.map(invoice => ({
    id: String(invoice.id || ''),
    amount: Number(invoice.amount) || 0,
    paid: Number(invoice.paid) || 0,
    stage: String(invoice.stage || ''),
    status: String(invoice.status || ''),
    due: String(invoice.due || ''),
    replacedBy: invoice.replacedBy || null,
    closedAt: invoice.closedAt || null
  })).sort((left, right) => left.id.localeCompare(right.id));
  return createHash('sha256').update(JSON.stringify({ quote, invoices: invoiceState })).digest('hex');
}

function projectIsInvoiceEligible(project, invoices) {
  const status = String(project?.status || '').trim().toLowerCase();
  return invoiceEligibleStatuses.has(status) || invoices.length > 0;
}

function invoiceBalance(total, invoices) {
  let billed = 0;
  for (const invoice of invoices) {
    const amount = Number(invoice?.amount);
    if (!Number.isFinite(amount) || amount <= 0 || amount > 1_000_000_000_000) return null;
    billed += amount;
    if (!Number.isFinite(billed) || billed > 1_000_000_000_000) return null;
  }
  return total - billed;
}

function validDueDate(value) {
  if (value === null) return true;
  const parsed = typeof value === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(value) ? new Date(`${value}T00:00:00.000Z`) : null;
  return !!parsed && Number.isFinite(parsed.getTime()) && parsed.toISOString().slice(0, 10) === value;
}

function prepareWhatsAppInvoiceProposal(installer, action, now = Date.now()) {
  if (!installer || action?.type !== 'prepare_invoice' || !action.invoiceRequest) return null;
  const workspace = installer.workspace || {};
  const project = (Array.isArray(workspace.projects) ? workspace.projects : []).find(item => item?.id === action.projectId);
  if (!project) return null;

  const invoices = activeProjectInvoices(workspace, project.id);
  const total = invoiceTotal(project);
  const remaining = invoiceBalance(total, invoices);
  if (!total || remaining === null || !projectIsInvoiceEligible(project, invoices) || remaining <= 0) return null;

  const request = action.invoiceRequest;
  let amount;
  let stage;
  if (request.kind === 'full') {
    if (invoices.length || request.amount !== null || request.stage !== null || request.dueDate !== null) return null;
    amount = total;
    stage = 'Project invoice';
  } else if (request.kind === 'staged') {
    if (!Number.isFinite(request.amount) || request.amount <= 0 || request.amount > remaining
      || typeof request.stage !== 'string' || !request.stage.trim() || request.stage.trim().length > 80
      || !validDueDate(request.dueDate)) return null;
    amount = request.amount;
    stage = request.stage.trim();
  } else return null;

  return {
    action: { type: 'prepare_invoice', projectId: project.id, view: null, label: 'Review invoice draft' },
    proposal: {
      kind: 'invoice_draft',
      projectId: project.id,
      invoiceKind: request.kind,
      amount,
      stage,
      dueDate: request.dueDate || null,
      total,
      remaining,
      baseFingerprint: projectInvoiceFingerprint(project, invoices),
      createdAt: now,
      expiresAt: now + proposalLifetimeMs,
      redeemedAt: null
    }
  };
}

function redeemWhatsAppInvoiceProposal(installer, proposal, now = Date.now()) {
  if (!installer || proposal?.kind !== 'invoice_draft' || proposal.expiresAt <= now || proposal.redeemedAt) return { error: 'expired' };
  const workspace = installer.workspace || {};
  const project = (Array.isArray(workspace.projects) ? workspace.projects : []).find(item => item?.id === proposal.projectId);
  if (!project) return { error: 'stale_invoice' };
  const invoices = activeProjectInvoices(workspace, project.id);
  const total = invoiceTotal(project);
  const remaining = invoiceBalance(total, invoices);
  const expectedAmount = proposal.invoiceKind === 'full' ? total : Number(proposal.amount);
  const invalidKind = proposal.invoiceKind === 'full'
    ? invoices.length > 0 || proposal.stage !== 'Project invoice' || proposal.dueDate !== null
    : proposal.invoiceKind !== 'staged' || !String(proposal.stage || '').trim();
  if (!total || remaining === null || !projectIsInvoiceEligible(project, invoices) || remaining <= 0 || invalidKind
    || !Number.isFinite(expectedAmount) || expectedAmount <= 0 || expectedAmount > remaining
    || expectedAmount !== Number(proposal.amount)
    || !validDueDate(proposal.dueDate)
    || proposal.baseFingerprint !== projectInvoiceFingerprint(project, invoices)) return { error: 'stale_invoice' };
  return {
    kind: 'invoice_draft',
    projectId: project.id,
    projectName: String(project.name || '').slice(0, 120),
    invoiceKind: proposal.invoiceKind,
    amount: expectedAmount,
    total,
    remaining,
    stage: proposal.stage,
    dueDate: proposal.dueDate
  };
}

module.exports = {
  invoiceTotal,
  projectInvoiceFingerprint,
  prepareWhatsAppInvoiceProposal,
  redeemWhatsAppInvoiceProposal
};
