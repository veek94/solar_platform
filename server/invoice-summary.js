'use strict';

const { invoiceTotal } = require('./whatsapp-invoice-proposal');

function quotationTotal(invoice, project) {
  const saved = Number(invoice?.quotationTotal);
  if (Number.isFinite(saved) && saved > 0) return saved;
  return invoiceTotal(project) || null;
}

module.exports = { quotationTotal };
