'use strict';

const assert = require('node:assert/strict');
const test = require('node:test');
const { buildPriceBenchmarks, benchmarkComparisons } = require('../server/price-benchmarks');

function installer(id, { consent = true, price = 100_000, source = 'installer', region = 'LAGOS' } = {}) {
  return {
    id,
    dataUseConsent: consent,
    dataUseConsentAt: consent ? '2026-12-01T00:00:00.000Z' : null,
    businessProfile: { serviceArea: region },
    workspace: { catalog: [{ id: `item-${id}`, brand: 'Acme', name: 'Solar 500', price: price / 100, cost: 1 }] },
    priceHistory: [{ productKey: 'acme solar 500', region, priceKobo: price, costKobo: 500, source, validFrom: '2026-12-18', recordedAt: '2026-12-18T12:00:00.000Z' }]
  };
}

test('price aggregates require five distinct consenting installers and expose no identities', () => {
  const installers = [
    ...Array.from({ length: 4 }, (_, index) => installer(`i${index}`)),
    installer('no-consent', { consent: false }),
    installer('supplier-source', { source: 'supplier_import' })
  ];
  assert.deepEqual(buildPriceBenchmarks(installers), []);
  installers.push(installer('i4', { price: 140_000 }));
  const [benchmark] = buildPriceBenchmarks(installers);
  assert.deepEqual(benchmark, {
    productKey: 'acme solar 500', region: 'LAGOS', month: '2026-12', medianPriceKobo: 100_000, contributors: '5+'
  });
  assert.equal(Object.hasOwn(benchmark, 'installerIds'), false);
});

test('multiple rows from one installer count once and only the latest monthly price is used', () => {
  const installers = Array.from({ length: 5 }, (_, index) => installer(`i${index}`, { price: 100_000 + index * 10_000 }));
  installers[0].priceHistory.push({
    ...installers[0].priceHistory[0], priceKobo: 900_000, recordedAt: '2026-12-19T12:00:00.000Z'
  });
  const [benchmark] = buildPriceBenchmarks(installers);
  assert.equal(benchmark.medianPriceKobo, 130_000);
  assert.equal(benchmark.contributors, '5+');
});

test('distributor purchase prices and pre-consent prices are excluded from selling-price benchmarks', () => {
  const installers = Array.from({ length: 5 }, (_, index) => installer(`i${index}`));
  installers[0].priceHistory[0].source = 'distributor_import';
  installers[1].priceHistory[0].recordedAt = '2026-11-30T23:59:59.000Z';
  assert.deepEqual(buildPriceBenchmarks(installers), []);
});

test('installer comparison returns only own item price and a threshold-qualified median', () => {
  const installers = Array.from({ length: 5 }, (_, index) => installer(`i${index}`, { price: 100_000 + index * 10_000 }));
  const current = {
    id: 'current',
    dataUseConsent: false,
    dataUseConsentAt: null,
    businessProfile: { serviceArea: 'Lagos' },
    workspace: { catalog: [{ id: 'own-item', brand: 'Acme', name: 'Solar 500', price: 1600, cost: 1 }] },
    priceHistory: []
  };
  const [comparison] = benchmarkComparisons(current, [...installers, current], { knownRegions: ['LAGOS', 'ABIA'] });
  assert.deepEqual(comparison, {
    catalogItemId: 'own-item', status: 'available', month: '2026-12', region: 'LAGOS',
    medianSellingPriceKobo: 120_000, installerSellingPriceKobo: 160_000, percentVsMedian: 33.3
  });
  assert.equal(Object.hasOwn(comparison, 'installerIds'), false);
  assert.equal(Object.hasOwn(comparison, 'costKobo'), false);
});

test('unknown service areas use national aggregate rather than exposing free-form location text', () => {
  const installers = Array.from({ length: 5 }, (_, index) => installer(`i${index}`, { region: 'NG' }));
  const current = {
    id: 'current',
    businessProfile: { serviceArea: 'A street address, Lagos' },
    workspace: { catalog: [{ id: 'own-item', brand: 'Acme', name: 'Solar 500', price: 1100 }] }
  };
  const [comparison] = benchmarkComparisons(current, installers, { knownRegions: ['LAGOS', 'ABIA'] });
  assert.equal(comparison.region, 'NG');
  assert.equal(comparison.status, 'available');
});
