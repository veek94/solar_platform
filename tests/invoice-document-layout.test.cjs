const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');

test('branded staged invoice shows full prices, requested payment and bank details', () => {
  const source = fs.readFileSync('app.js', 'utf8');
  const start = source.indexOf('function invoiceDocumentMarkup(');
  const end = source.indexOf('function printInvoice(', start);
  assert.ok(start >= 0 && end > start);
  const context = {
    esc: value => String(value).replaceAll('&', '&amp;').replaceAll('<', '&lt;'),
    money: value => '₦' + Number(value).toLocaleString('en-US'),
    invoiceDisplayItems: invoice => invoice.quotationItems,
    invoiceQuotationTotal: invoice => invoice.quotationTotal,
    invoiceStageLabel: () => ' (80% of quotation)',
    invoiceBankMarkup: details => details ? '<dl>Bank account</dl>' : '',
    documentContactMarkup: () => '<section>Business</section>',
    sunwiseDocumentLogo: () => '<svg></svg>',
    documentSunwiseFooter: () => 'Powered by Sunwise',
    window: { SunwiseEngineeringUtils: { customerItemLabel: label => label } }
  };
  const render = vm.runInNewContext(source.slice(start, end) + '; invoiceDocumentMarkup', context);
  const html = render({
    id: 'INV-1', customer: 'Customer <A>', amount: 1563296, paid: 0,
    quotationTotal: 1954120, quotationItems: [{ label: 'Panel', qty: 2, price: 500000 }]
  }, { city: 'Lagos' }, { paymentDetails: {} });
  for (const value of ['Sunwise', 'Invoice', '₦1,954,120', '₦1,563,296', '80% of quotation', 'Bank details', '₦1,000,000', 'Customer &lt;A>']) {
    assert.ok(html.includes(value), value);
  }
  assert.ok(!html.includes('Customer <A>'));
});
