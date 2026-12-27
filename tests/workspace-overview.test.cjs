'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const vm = require('node:vm');

test('Overview shows the active invoice balance and counts carried payments once', () => {
  const source = fs.readFileSync(path.join(__dirname, '..', 'app.js'), 'utf8');
  const overview = /^function overviewCard[\s\S]*?(?=^const modalHistory)/m.exec(source)?.[0];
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
  assert.match(html, /data-invoice-filter="paid"/);
  assert.match(html, /data-invoice-filter="open"/);
  assert.match(html, /Start a site survey/);
  assert.match(html, /data-view="today"/);
});

test('project search and exact status filters update the same list without rebuilding it', () => {
  const source = fs.readFileSync(path.join(__dirname, '..', 'app.js'), 'utf8');
  const filter = /^function filterProjects\(\) \{[\s\S]*?^\}/m.exec(source)?.[0];
  assert.ok(filter);
  const rows = [
    { dataset: { projectSearch: 'north estates lagos', projectStatus: 'Completed' } },
    { dataset: { projectSearch: 'north solar lagos', projectStatus: 'Customer accepted' } },
    { dataset: { projectSearch: 'east solar abuja', projectStatus: 'Customer accepted' } }
  ];
  const count = {};
  const empty = {};
  const context = {
    projectQuery: ' North ',
    projectStatus: 'Customer accepted',
    document: {
      querySelectorAll: () => rows,
      getElementById: id => id === 'project-no-results' ? empty : count
    }
  };
  const applyFilters = vm.runInNewContext(filter + '\nfilterProjects;', context);
  applyFilters();
  assert.deepEqual(rows.map(row => row.hidden), [true, false, true]);
  assert.equal(count.textContent, '1 of 3 projects');
  assert.equal(empty.hidden, true);
  context.projectQuery = 'Missing project';
  applyFilters();
  assert.equal(empty.hidden, false);
});
