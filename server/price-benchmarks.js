'use strict';

const { normalizeProductKey } = require('./price-import');

// Benchmarks describe installers' customer-facing selling prices. Distributor
// lists are purchase prices and must never enter this aggregate.
const ALLOWED_SOURCES = new Set(['installer']);

function regionKey(value, knownRegions = null) {
  const normalized = String(value || '').normalize('NFKD').replace(/[^a-z0-9]/gi, '').toUpperCase();
  if (!normalized) return 'NG';
  return Array.isArray(knownRegions) && !knownRegions.includes(normalized) ? 'NG' : normalized;
}

function median(numbers) {
  const ordered = [...numbers].sort((left, right) => left - right);
  const middle = Math.floor(ordered.length / 2);
  return ordered.length % 2 ? ordered[middle] : (ordered[middle - 1] + ordered[middle]) / 2;
}

function buildPriceBenchmarks(installers, { minimumInstallers = 5, knownRegions = null } = {}) {
  if (!Number.isInteger(minimumInstallers) || minimumInstallers < 5) throw new Error('Price benchmarks require at least five installers.');
  const groups = new Map();
  for (const installer of Array.isArray(installers) ? installers : []) {
    if (installer?.dataUseConsent !== true || typeof installer.id !== 'string') continue;
    const consentAt = Date.parse(installer.dataUseConsentAt || '');
    if (!Number.isFinite(consentAt)) continue;
    const entries = Array.isArray(installer.priceHistory) ? installer.priceHistory : [];
    for (const entry of entries) {
      if (!entry || !ALLOWED_SOURCES.has(entry.source)) continue;
      const key = String(entry.productKey || '').trim();
      const region = regionKey(entry.region, knownRegions);
      const priceKobo = Number(entry.priceKobo);
      const date = new Date(entry.recordedAt || '');
      if (!key || !Number.isSafeInteger(priceKobo) || priceKobo <= 0 || !Number.isFinite(date.getTime()) || date.getTime() < consentAt) continue;
      const validFrom = /^\d{4}-\d{2}-\d{2}$/.test(String(entry.validFrom || '')) ? String(entry.validFrom) : date.toISOString().slice(0, 10);
      const month = validFrom.slice(0, 7);
      const groupKey = `${key}\0${region}\0${month}`;
      let group = groups.get(groupKey);
      if (!group) {
        group = { productKey: key, region, month, installerEntries: new Map() };
        groups.set(groupKey, group);
      }
      const previous = group.installerEntries.get(installer.id);
      const effectiveTime = Date.parse(`${validFrom}T00:00:00.000Z`);
      if (!previous || effectiveTime > previous.effectiveTime || (effectiveTime === previous.effectiveTime && date.getTime() > previous.recordedTime)) {
        group.installerEntries.set(installer.id, { priceKobo, effectiveTime, recordedTime: date.getTime() });
      }
    }
  }
  return [...groups.values()]
    .filter(group => group.installerEntries.size >= minimumInstallers)
    .map(group => ({
      productKey: group.productKey,
      region: group.region,
      month: group.month,
      medianPriceKobo: Math.round(median([...group.installerEntries.values()].map(entry => entry.priceKobo))),
      contributors: '5+'
    }))
    .sort((left, right) => right.month.localeCompare(left.month) || left.productKey.localeCompare(right.productKey) || left.region.localeCompare(right.region));
}

function benchmarkComparisons(installer, allInstallers, { knownRegions = null } = {}) {
  const catalog = installer?.workspace?.catalog || [];
  const region = regionKey(installer?.businessProfile?.stateCode || installer?.businessProfile?.serviceArea, knownRegions);
  const benchmarks = buildPriceBenchmarks(allInstallers, { knownRegions });
  const latest = new Map();
  for (const benchmark of benchmarks) {
    const key = `${benchmark.productKey}\0${benchmark.region}`;
    if (!latest.has(key)) latest.set(key, benchmark);
  }
  return catalog.map(item => {
    const productKey = normalizeProductKey(item.brand, item.name);
    const key = `${productKey}\0${region}`;
    const benchmark = latest.get(key);
    const priceKobo = Math.round(Number(item.price) * 100);
    if (!benchmark || !Number.isSafeInteger(priceKobo) || priceKobo <= 0 || benchmark.medianPriceKobo <= 0) {
      return { catalogItemId: String(item.id), status: 'not_enough_data' };
    }
    const percent = Math.round(((priceKobo - benchmark.medianPriceKobo) / benchmark.medianPriceKobo) * 1000) / 10;
    return {
      catalogItemId: String(item.id),
      status: 'available',
      month: benchmark.month,
      region,
      medianSellingPriceKobo: benchmark.medianPriceKobo,
      installerSellingPriceKobo: priceKobo,
      percentVsMedian: percent
    };
  });
}

module.exports = { buildPriceBenchmarks, benchmarkComparisons, regionKey, median };
