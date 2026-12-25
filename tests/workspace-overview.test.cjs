'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const vm = require('node:vm');

test('Overview shows the active invoice balance and counts carried payments once', () => {
  const source = fs.readFileSync(path.join(__dirname, '..', 'app.js'), 'utf8');
  const overview = /^function homeView\(\)\{[\s\S]*?(?=^function )/m.exec(source)?.[0];
  const currentInvoices = /^function activeInvoices\(\)[^\r\n]+/m.exec(source)?.[0];
  assert.ok(overview && currentInvoices);
  const html = vm.runInNewContext(overview + '\n' + currentInvoices + '\nhomeView();', {
    db: {
      projects: [],
      invoices: [
        { amount: 7500, paid: 2000, status: 'Revised', replacedBy: 'INV-1-R2' },
        { amount: 9300, paid: 2000, status: 'Part paid' },
        { amount: 500, paid: 500, status: 'Paid' }
      ]
    },
    activeInstaller: null,
    window: { sunwiseDashboardGreeting: () => ({ greeting: 'Hello', date: 'Today' }) },
    esc: String,
    money: value => 'NGN ' + value,
    pageHead: (_eyebrow, _title, _desc, buttons) => buttons
  });
  assert.match(html, /Outstanding balance[\s\S]*?NGN 7300/);
  assert.match(html, /Payments recorded[\s\S]*?NGN 2500/);
  assert.match(html, /2 current invoices/);
  assert.match(html, /data-view="today"/);
});
