'use strict';

const assert = require('node:assert/strict');
const test = require('node:test');
const { buildLegacyCoreRows } = require('../server/db/legacy-core-rows');
const { decryptField } = require('../server/security');
const { deterministicLegacyUuid } = require('../server/db/legacy-ids');

const installerId = '2a8db0b4-d301-41d8-a42e-cc86095c24ce';
const fieldKeys = { 1: Buffer.alloc(32, 12) };

function fixture() {
  return {
    id: installerId,
    workspace: {
      catalog: [{
        id: 'eq-1', category: 'Inverter', brand: 'Sunwise', name: 'Hybrid 5 kVA', cost: 330000,
        price: 380000, warrantyYears: 5, stock: 'In stock', dimension: '48V',
        technicalSpecs: { ratedVa: 5000, systemV: 48 }
      }],
      projects: [{
        id: 'prj-1', customerId: 'customer-1', name: 'Demo project', customer: 'Amina Bello',
        phone: '+234 803 123 4567', email: 'amina@example.test', address: '10 Sample Road',
        status: 'Quote ready', state: 'Lagos', city: 'Ikeja', type: 'Residential', created: '2026-12-04',
        psh: 4.5, pshSource: 'NASA POWER', appliances: [
          { name: 'Freezer', category: 'Appliance', qty: 1, watts: 240, hours: 8, backupHours: 4 },
          { name: 'TV', category: 'Appliance', qty: 2, watts: 100, hoursPerDay: 5, hoursInWindow: 2 }
        ]
      }],
      invoices: []
    }
  };
}

test('legacy core rows map stable relationships and encrypt customer contacts', () => {
  const source = fixture();
  const before = structuredClone(source);
  const rows = buildLegacyCoreRows(source, { fieldKeys, activeKid: 1 });
  const customerId = deterministicLegacyUuid(installerId, 'customer', 'customer-1');
  const projectId = deterministicLegacyUuid(installerId, 'project', 'prj-1');
  const catalogId = deterministicLegacyUuid(installerId, 'catalog_item', 'eq-1');

  assert.equal(rows.customers.length, 1);
  assert.equal(rows.projects.length, 1);
  assert.equal(rows.catalogItems.length, 1);
  assert.equal(rows.appliances.length, 2);
  assert.equal(rows.projects[0].customer_id, customerId);
  assert.equal(rows.projects[0].id, projectId);
  assert.equal(rows.projects[0].status, 'quoted');
  assert.equal(rows.projects[0].created_at, '2026-12-04T00:00:00.000Z');
  assert.equal(rows.appliances[0].position, 0);
  assert.equal(rows.appliances[0].hours_per_day, 8);
  assert.equal(rows.appliances[0].hours_in_window, 4);
  assert.equal(rows.catalogItems[0].id, catalogId);
  assert.equal(rows.catalogItems[0].kind, 'inverter');
  assert.equal(rows.catalogItems[0].cost_kobo, 33000000);
  assert.equal(rows.catalogItems[0].warranty_months, 60);
  assert.deepEqual(rows.catalogItems[0].specs, {
    ratedVa: 5000,
    systemV: 48,
    legacy: { dimension: '48V', stock: 'In stock', warrantyYears: 5 }
  });
  assert.equal(decryptField(rows.customers[0].phone_enc, fieldKeys, `customers.phone_enc:${customerId}`), '+234 803 123 4567');
  assert.equal(decryptField(rows.customers[0].email_enc, fieldKeys, `customers.email_enc:${customerId}`), 'amina@example.test');
  assert.equal(decryptField(rows.customers[0].address_enc, fieldKeys, `customers.address_enc:${customerId}`), '10 Sample Road');
  assert.deepEqual(source, before, 'mapping does not mutate the encrypted-store source object');
});

test('legacy core rows preserve aggregate survey quantities without inventing missing inputs', () => {
  const source = fixture();
  source.workspace.projects[0] = {
    id: 'prj-aggregate', name: 'Aggregate project', customer: 'Customer', status: 'In progress',
    surveyMode: 'aggregate', aggregateLoad: {
      dailyEnergyKwh: 4.1, peakLoadKw: 0.5, surgeExtraW: 200, backupWindow: { start: 18, end: 6 }
    }, appliances: []
  };
  const rows = buildLegacyCoreRows(source);
  assert.equal(rows.projects[0].load_mode, 'aggregate');
  assert.equal(rows.projects[0].aggregate_daily_wh, 4100);
  assert.equal(rows.projects[0].aggregate_running_w, 500);
  assert.equal(rows.projects[0].aggregate_surge_extra_w, 200);
  assert.equal(rows.projects[0].backup_start, 18);
  assert.equal(rows.projects[0].backup_end, 6);
  assert.equal(rows.projects[0].psh_design, null);
});

test('legacy core rows preserve price history against mapped inventory IDs', () => {
  const source = fixture();
  source.priceHistory = [{
    catalogItemId: 'eq-1', productKey: 'sunwise hybrid 5 kVA', region: 'LAGOS',
    costKobo: 33_000_000, priceKobo: 38_000_000, source: 'installer',
    validFrom: '2026-12-01', recordedAt: '2026-12-04T10:00:00.000Z'
  }];
  const rows = buildLegacyCoreRows(source, { fieldKeys, activeKid: 1 });
  assert.deepEqual(rows.priceHistory, [{
    installer_id: installerId,
    catalog_item_id: deterministicLegacyUuid(installerId, 'catalog_item', 'eq-1'),
    product_key: 'sunwise hybrid 5 kVA'.toLocaleLowerCase('en'), region: 'LAGOS',
    cost_kobo: 33_000_000, price_kobo: 38_000_000, source: 'installer',
    valid_from: '2026-12-01', recorded_at: '2026-12-04T10:00:00.000Z'
  }]);
});

test('legacy core rows retain deleted-item history by product key and reject invalid history dates', () => {
  const unknownProduct = fixture();
  unknownProduct.priceHistory = [{ catalogItemId: 'eq-missing', productKey: 'sunwise hybrid 5 kVA', region: 'LAGOS', costKobo: 1, priceKobo: 2, source: 'installer', validFrom: '2026-12-01', recordedAt: '2026-12-04T10:00:00.000Z' }];
  const retained = buildLegacyCoreRows(unknownProduct, { fieldKeys, activeKid: 1 }).priceHistory[0];
  assert.equal(retained.catalog_item_id, null);
  assert.equal(retained.product_key, 'sunwise hybrid 5 kva');

  const badDate = fixture();
  badDate.priceHistory = [{ catalogItemId: 'eq-1', productKey: 'sunwise hybrid 5 kVA', region: 'LAGOS', costKobo: 1, priceKobo: 2, source: 'installer', validFrom: '2026-02-30', recordedAt: '2026-12-04T10:00:00.000Z' }];
  assert.throws(() => buildLegacyCoreRows(badDate, { fieldKeys, activeKid: 1 }), /valid-from timestamp is invalid/);
});

test('legacy core rows require encryption keys and reject conflicting shared customer identities', () => {
  assert.throws(() => buildLegacyCoreRows(fixture()), /FIELD_KEYS/);
  const source = fixture();
  source.workspace.projects.push({
    ...structuredClone(source.workspace.projects[0]), id: 'prj-2', name: 'Second project',
    phone: '+234 800 000 0000'
  });
  assert.throws(() => buildLegacyCoreRows(source, { fieldKeys, activeKid: 1 }), /conflicting details/);
});

test('legacy core rows fail closed on unsupported categories and invalid source timestamps', () => {
  const category = fixture();
  category.workspace.catalog[0].category = 'Unknown category';
  assert.throws(() => buildLegacyCoreRows(category, { fieldKeys, activeKid: 1 }), /category cannot be mapped/);
  const timestamp = fixture();
  timestamp.workspace.projects[0].createdAt = 'last week';
  assert.throws(() => buildLegacyCoreRows(timestamp, { fieldKeys, activeKid: 1 }), /timestamp is invalid/);
});
