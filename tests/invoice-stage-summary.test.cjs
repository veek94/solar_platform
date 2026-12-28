'use strict';

const assert = require('node:assert/strict');
const test = require('node:test');
const { quotationTotal } = require('../server/invoice-summary');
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
    assert.match(text, /This stage \/ invoice amount\s+NGN 1,440,000/);
    assert.match(text, /Balance due/);
    assert.match(text, /NGN 1,340,000/);
  } finally { await doc.destroy(); }
});
