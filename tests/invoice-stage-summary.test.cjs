'use strict';

const assert = require('node:assert/strict');
const test = require('node:test');
const { quotationTotal, quotationItems } = require('../server/invoice-summary');
const { customerPdf } = require('../server/customer-pdf');

test('staged invoices retain their quotation total and display the stage amount separately', async () => {
  const project = { name: 'Home solar', customer: 'Test customer', items: [{ label: 'System', qty: 1, price: 2000000 }] };
  assert.equal(quotationTotal({ quotationTotal: 1800000 }, project), 1800000);
  assert.equal(quotationTotal({}, project), 2000000);
  assert.equal(quotationTotal({}, { items: [] }), null);
  const invoice = { id: 'INV-TEST', stage: 'Deposit', amount: 1440000, quotationTotal: 1800000, paid: 100000, due: '2027-01-04',
    items: [{ label: 'System share', qty: 1, price: 1440000 }] };
  const bytes = await customerPdf({ project, businessContact: { businessName: 'Test Solar' } }, invoice);
  const pdfjs = await import('pdfjs-dist/legacy/build/pdf.mjs');
  const doc = await pdfjs.getDocument({ data: new Uint8Array(bytes), useSystemFonts: true }).promise;
  try {
    const content = await (await doc.getPage(1)).getTextContent();
    const text = content.items.map(item => item.str).join(' ');
    assert.match(text, /Full quotation total\s+NGN 1,800,000/);
    assert.match(text, /Amount for this stage \(80% of quotation\)\s+NGN 1,440,000/);
    assert.match(text, /Payment for this stage: 80% of the full quotation/);
    assert.match(text, /Balance due/);
    assert.match(text, /NGN 1,340,000/);
  } finally { await doc.destroy(); }
});

test('staged invoice retains full equipment prices and never invents a changed quotation', async () => {
  const project = { name: 'Home solar', customer: 'Test customer', items: [
    { label: 'Inverter', qty: 1, price: 500000, cost: 300000 },
    { label: 'Panels', qty: 2, price: 250000, cost: 100000 }
  ] };
  const invoice = { id: 'INV-2', stage: 'Deposit', amount: 800000, quotationTotal: 1000000, paid: 0,
    items: [{ label: 'Inverter share', qty: 1, price: 400000 }, { label: 'Panels share', qty: 2, price: 200000 }] };
  invoice.quotationItems = quotationItems(invoice, project);
  assert.equal(invoice.quotationItems[0].price, 500000);
  assert.equal(invoice.quotationItems[0].cost, undefined);
  assert.deepEqual(quotationItems({ quotationTotal: 900000 }, project), []);
  const bytes = await customerPdf({ project, businessContact: { businessName: 'Test Solar' } }, invoice);
  const pdfjs = await import('pdfjs-dist/legacy/build/pdf.mjs');
  const doc = await pdfjs.getDocument({ data: new Uint8Array(bytes), useSystemFonts: true }).promise;
  try {
    const content = await (await doc.getPage(1)).getTextContent();
    const text = content.items.map(item => item.str).join(' ');
    assert.match(text, /Full quotation items and prices/);
    assert.match(text, /Inverter\s+1\s+500,000\s+500,000/);
    assert.match(text, /Panels\s+2\s+250,000\s+500,000/);
    assert.match(text, /Full quotation total\s+NGN 1,000,000/);
    assert.match(text, /Amount for this stage \(80% of quotation\)\s+NGN 800,000/);
  } finally { await doc.destroy(); }
});
