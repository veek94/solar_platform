'use strict';

const assert = require('node:assert/strict');
const test = require('node:test');
const {
  normalizeProductKey,
  parseSupplierPriceCsv,
  previewSupplierPriceRows
} = require('../server/price-import');

const header = 'sku,name,brand,kind,price_ngn,valid_from';

test('supplier CSV parser requires the exact header set and normalizes model keys', () => {
  const rows = parseSupplierPriceCsv(`${header}\nS-1,"RT 600W, Mono",Jinko,panel,20,000,2026-12-01`, { today: '2026-12-18' });
  assert.equal(rows[0].status, 'rejected'); // an unquoted comma splits the price into two CSV fields
  assert.equal(normalizeProductKey(' JINKO  ', ' RT 600W Mono '), 'jinko rt 600w mono');
  assert.throws(() => parseSupplierPriceCsv('sku,name,brand,kind,price_ngn\n1,Model,Brand,Inverter,20', { today: '2026-12-18' }), /missing required columns: valid_from/);
});

test('quoted CSV fields, thousands separators, and NGN-to-kobo conversion are handled', () => {
  const rows = parseSupplierPriceCsv(`${header}\nS-1,"RT 600W, Mono",Jinko,panel,"20,000.50",2026-12-01`, { today: '2026-12-18' });
  assert.equal(rows[0].name, 'RT 600W, Mono');
  assert.equal(rows[0].category, 'Solar panel');
  assert.equal(rows[0].costKobo, 2_000_050);
  assert.equal(rows[0].productKey, 'jinko rt 600w, mono');
});

test('row-level errors reject invalid amounts, dates, categories, duplicates, and future prices', () => {
  const csv = [
    header,
    'S-1,Model,Brand,Inverter,-1,2026-12-01',
    'S-2,Model 2,Brand,Inverter,12abc,2026-12-01',
    'S-3,Model 3,Brand,Inverter,100,2026-02-30',
    'S-4,Model 4,Brand,Unknown,100,2026-12-01',
    'S-5,Future,Brand,Inverter,100,2027-01-01',
    'S-6,Same,Brand,Inverter,100,2026-12-01',
    'S-7,Same,Brand,Inverter,200,2026-12-01'
  ].join('\n');
  const rows = parseSupplierPriceCsv(csv, { today: '2026-12-18' });
  assert.equal(rows.length, 7);
  assert.ok(rows.every(row => row.status === 'rejected' || row.productKey === 'brand same'));
  assert.match(rows[0].reason, /non-negative/);
  assert.match(rows[1].reason, /non-negative/);
  assert.match(rows[2].reason, /real date/);
  assert.match(rows[3].reason, /not supported/);
  assert.match(rows[4].reason, /future/);
  assert.equal(rows[6].reason, 'This product appears more than once in the file.');
});

test('slash dates are accepted only when the day and month are clear', () => {
  const rows = parseSupplierPriceCsv([
    header,
    'A,Model A,Brand,Inverter,100,25/12/2026',
    'B,Model B,Brand,Inverter,100,12/25/2026',
    'C,Model C,Brand,Inverter,100,12/12/2026',
    'D,Model D,Brand,Inverter,100,2/5/2026',
    'E,Model E,Brand,Inverter,100,29/2/2026',
    'F,Model F,Brand,Inverter,100,13/1/2027'
  ].join('\n'), { today: '2026-12-25' });
  assert.deepEqual(rows.slice(0, 3).map(row => row.validFrom), ['2026-12-25', '2026-12-25', '2026-12-12']);
  assert.match(rows[3].reason, /day and month/);
  assert.match(rows[4].reason, /real date/);
  assert.match(rows[5].reason, /future/);
});

test('dry run reports added, changed, unchanged, and rejected rows without changing the catalog', () => {
  const parsed = parseSupplierPriceCsv([
    header,
    'A,Model A,Brand,Inverter,100,2026-12-01',
    'B,Model B,Brand,Battery,200,2026-12-01',
    'C,Model C,Brand,panel,300,2026-12-01',
    'D,Model D,Brand,Inverter,-4,2026-12-01'
  ].join('\n'), { today: '2026-12-18' });
  const catalog = [
    { id: 'a1', brand: 'Brand', name: 'Model A', category: 'Inverter', cost: 80, price: 140 },
    { id: 'b1', brand: 'Brand', name: 'Model B', category: 'Battery', cost: 200, price: 400 },
    { id: 'c1', brand: 'Brand', name: 'Model C', category: 'Breaker', cost: 250, price: 450 }
  ];
  const preview = previewSupplierPriceRows(parsed, catalog);
  assert.deepEqual(preview.summary, { added: 0, changed: 1, unchanged: 1, rejected: 2 });
  assert.equal(preview.rows[0].status, 'changed');
  assert.equal(preview.rows[1].status, 'unchanged');
  assert.match(preview.rows[2].reason, /different category/);
  assert.equal(catalog[0].cost, 80);
  assert.equal(catalog[0].price, 140);
});

test('supplier CSV has bounded size, row count, and rejects malformed quoting', () => {
  assert.throws(() => parseSupplierPriceCsv('x'.repeat(1_000_001)), /1 MB or smaller/);
  assert.throws(() => parseSupplierPriceCsv(`${header}\nS,"Unclosed,Brand,Inverter,2,2026-12-01`), /unclosed quoted field/);
  assert.throws(() => parseSupplierPriceCsv(`${header}\nS,Model,Brand,Inverter,"2"oops,2026-12-01`), /unexpected text/);
});

test('supplier exports preserve quoted product names, naira costs and review notes across delimiters', () => {
  const {inspect, combine} = require('../shared/supplier-csv');
  const sheets = [';', '\t', ','].map((sep,i) => inspect(
    ['Product Type','Price (NGN/pc)','Manufacturer','Category','Effective Date','Notes'].join(sep) + '\n' +
    ['"Panel, ' + i + '"','"₦20,000.50"','Acme','panel','25/12/2025','Check power'].join(sep)));
  const rows = parseSupplierPriceCsv(combine(sheets), {today:'2026-01-01'});
  assert.equal(rows.length,3);
  rows.forEach((row,i) => {
    assert.equal(row.name, 'Panel, ' + i);
    assert.equal(row.costKobo,2000050);
    assert.equal(row.reviewNote,'Check power');
    assert.equal(row.validFrom,'2025-12-25');
  });
  assert.equal(inspect('Name,Price,Cost\nPanel,10,8').columns.price_ngn,-1);
});
