'use strict';

const { invoiceTotal } = require('./whatsapp-invoice-proposal');

function quotationTotal(invoice, project) {
  const saved = Number(invoice?.quotationTotal);
  if (Number.isFinite(saved) && saved > 0) return saved;
  return invoiceTotal(project) || null;
}

function quotationItems(invoice, project) {
  const source = Array.isArray(invoice?.quotationItems) && invoice.quotationItems.length ? invoice.quotationItems : project?.items;
  const total = quotationTotal(invoice, project);
  if (!Array.isArray(source) || !total) return [];
  const calculated = invoiceTotal({ items: source });
  if (Math.abs(calculated - total) > 0.01) return [];
  return source.map(item => ({ label: String(item.label || ''), qty: Number(item.qty), price: Number(item.price),
    catalogId: item.catalogId || undefined, warrantyYears: item.warrantyYears ?? null }));
}

module.exports = { quotationTotal, quotationItems };
