const test = require('node:test');
const assert = require('node:assert/strict');
const vm = require('node:vm');
const S = require('../shared/sizing.js');
const U = require('../shared/utils.js');
const Core = require('../sizing-core.js');

const close = (a, b, eps = 0.5) => assert.ok(Math.abs(a - b) <= eps, `${a} !~ ${b}`);

test('browser compatibility facade delegates to the single shared design implementation', () => {
  assert.equal(Core.calculateDesign, S.calculateDesign);
  assert.equal(Core.calculateAggregateLoadDesign, S.calculateAggregateLoadDesign);
  assert.equal(Core.inferredSurgeMultiplier, S.inferredSurgeMultiplier);
});

test('shared name-based surge defaults cover common motor loads and return zero for non-motors', () => {
  for (const name of ['Refrigerator', 'fridge', 'Freezer', 'water pump', 'borehole pump', 'compressor']) {
    assert.equal(S.inferredSurgeMultiplier(name), 5, name);
  }
  for (const name of ['inverter AC', 'inverter air conditioner']) assert.equal(S.inferredSurgeMultiplier(name), 2, name);
  for (const name of ['air conditioner', 'standard air conditioner']) assert.equal(S.inferredSurgeMultiplier(name), S.SURGE_DEFAULTS.ac_standard, name);
  for (const name of ['washing machine', 'washer']) assert.equal(S.inferredSurgeMultiplier(name), S.SURGE_DEFAULTS.washing_machine, name);
  assert.equal(S.inferredSurgeMultiplier('ceiling fan'), 2);
  for (const name of ['television', 'LED lamp', '', null, undefined]) assert.equal(S.inferredSurgeMultiplier(name), 0, String(name));
});

test('workspace sizing defaults migrate legacy PF once and preserve versioned user choices', () => {
  assert.equal(S.normalizeSizingDefaults().inverterPowerFactorPct, 80);
  assert.equal(S.normalizeSizingDefaults({ inverterPowerFactorPct: 100 }).inverterPowerFactorPct, 80);
  assert.equal(S.normalizeSizingDefaults({ inverterPowerFactorPct: 100 }, S.DESIGN_SIZING_VERSION).inverterPowerFactorPct, 100);
  assert.equal(S.normalizeSizingDefaults({ inverterPowerFactorPct: 0 }).inverterPowerFactorPct, 80);
});

const HOUSE = [
  { name: 'fridge', qty: 1, watts: 150, isMotor: true, surgeMult: 5, hoursPerDay: 24, hoursInWindow: 6 },
  { name: 'fan', qty: 3, watts: 60, hoursPerDay: 12, hoursInWindow: 6 },
  { name: 'tv', qty: 1, watts: 100, hoursPerDay: 6, hoursInWindow: 6 },
  { name: 'bulb', qty: 6, watts: 10, hoursPerDay: 6, hoursInWindow: 6 }
];
const WIN = { start: 18, end: 24 };

test('G1 inverter: surge and PF change the answer (old logic gave 613 VA)', () => {
  const l = S.computeLoads({ appliances: HOUSE, window: WIN });
  assert.equal(l.runningW, 490);
  assert.equal(l.surgeExtraW, 600);
  const r = S.requiredInverter(l);
  close(r.requiredVA, 1703.125);
  close(r.requiredSurgeVA, 1362.5);
  const old = (490 / 1.0) * 1.25; close(old, 612.5);
  const inv = S.selectInverter([
    { id: '1kva', ratedVa: 1000, surgeVa: 2000, costKobo: 1 }, { id: '2kva', ratedVa: 2000, surgeVa: 4000, costKobo: 2 },
    { id: '2kva-weak', ratedVa: 2000, surgeVa: 1300, costKobo: 1 }], r);
  assert.equal(inv.item.id, '2kva'); // 1 kVA too small, weak-surge unit rejected
});

test('G2 battery: chemistry and efficiency', () => {
  const l = S.computeLoads({ appliances: HOUSE, window: WIN });
  close(l.backupWh, 2940);
  close(S.requiredBattery(l, 'lifepo4').eNominalWh, 4083.33, 0.01);
  close(S.requiredBattery(l, 'agm').eNominalWh, 6533.33, 0.01);
  assert.ok(S.requiredBattery(l, 'agm').eNominalWh >= S.requiredBattery(l, 'lifepo4').eNominalWh);
});

test('G3 profile: flat reproduces total/24; evening-heavy gives more', () => {
  const flat = S.computeLoadsAggregate({ dailyWh: 24000, runningW: 1000, window: WIN });
  close(flat.backupWh, 6000);
  const heavy = S.computeLoadsAggregate({ dailyWh: 24000, runningW: 1000, window: WIN, profile: { night: 0.1, day: 0.3, evening: 0.6 } });
  close(heavy.backupWh, 14400);
  assert.deepEqual(S.windowHours(22, 4), [22, 23, 0, 1, 2, 3]);
  assert.equal(S.windowHours(5, 5).length, 24);
});

test('survey sizing applies a selected backup window and an aggregate time-of-day profile', () => {
  const aggregate = Core.calculateAggregateLoadDesign(
    { dailyEnergyKwh: 24, peakLoadKw: 2, backupHours: 8 }, 4.5, Core.DEFAULT_SIZING_PARAMS,
    { window: { start: 18, end: 24 }, profile: { night: 0.1, day: 0.3, evening: 0.6 }, offGrid: true }
  );
  close(aggregate.backupEnergy, 14.4, 0.01);
  assert.equal(aggregate.assumptions.batteryShare, 0.7);
  const detailed = Core.calculateDesign([
    { name: 'Light', qty: 1, watts: 100, hours: 5, backupHours: 4, useFactor: 1, dutyCycle: 1, isMotor: false }
  ], 4.5, Core.DEFAULT_SIZING_PARAMS, { window: { start: 18, end: 22 } });
  close(detailed.backupEnergy, 0.4, 0.01);
  assert.throws(() => Core.calculateDesign([
    { name: 'Light', qty: 1, watts: 100, hours: 5, backupHours: 6, isMotor: false }
  ], 4.5, Core.DEFAULT_SIZING_PARAMS, { window: { start: 18, end: 22 } }), /hoursInWindow/);
});

const PANEL = { id: 'p550', wp: 550, voc: 49.5, vmp: 41.5, isc: 14, tcVoc: -0.0025, tcVmp: -0.0029 };
const INV = { vdcMax: 500, mpptMin: 120, mpptMax: 450, nMppt: 2, maxIscPerMppt: 30, maxPvInputW: 6000 };

test('G4 array: string limits are respected', () => {
  const { array } = S.designArray(3000, [PANEL], INV);
  assert.equal(array.series, 6); assert.equal(array.parallel, 1); assert.equal(array.arrayWp, 3300);
  assert.ok(array.vocColdString <= INV.vdcMax);
  const none = S.designArray(3000, [PANEL], { ...INV, vdcMax: 200 });
  assert.equal(none.array, null);
  assert.match(none.rejected[0].reason, /no series count/);
});

test('PV array sizing shows a balanced per-MPPT string allocation from nameplate current limits', () => {
  const designed = S.designArray(9900, [PANEL], { ...INV, maxPvInputW: 11000 }).array;
  assert.equal(designed.parallel, 3);
  assert.deepEqual(designed.mpptAllocation, [
    { mppt: 1, parallelStrings: 2, arrayIscA: 28 },
    { mppt: 2, parallelStrings: 1, arrayIscA: 14 }
  ]);
  assert.equal(designed.mpptAllocation.reduce((total, item) => total + item.parallelStrings, 0), designed.parallel);
  assert.ok(designed.mpptAllocation.every(item => item.arrayIscA <= INV.maxIscPerMppt));
  const incomplete = S.designArray(9900, [PANEL], { ...INV, nMppt: undefined });
  assert.equal(incomplete.array, null);
  assert.match(incomplete.rejected[0].reason, /MPPT count or per-MPPT current limit is missing/);
});

test('G5 breaker and cable (cableTable values are TEST FIXTURES, not real ratings)', () => {
  assert.equal(S.breakerFor(100).standardA, 125);
  const table = [{ csa: 6, ampacity: 60 }, { csa: 10, ampacity: 90 }, { csa: 16, ampacity: 130 }, { csa: 25, ampacity: 170 }];
  const c = S.cableFor({ currentA: 100, lengthOneWayM: 3, systemV: 48, breakerA: 125, cableTable: table });
  close(c.minCsaForDropMm2, 8.5833, 0.001);
  assert.equal(c.chosen.csa, 16); // 10 mm² passes voltage drop but its ampacity < 125 A breaker
});

test('G6 installation cost scales with job size and margin is computed', () => {
  const rates = { callout: { cost: 5000000, price: 8000000 }, perKwp: { cost: 2000000, price: 3000000 },
                  perKva: { cost: 500000, price: 800000 }, perKwh: { cost: 300000, price: 500000 } };
  const small = S.installationCost(rates, { arrayKwp: 1, inverterKva: 1, batteryKwh: 2 });
  const big = S.installationCost(rates, { arrayKwp: 10, inverterKva: 10, batteryKwh: 20 });
  assert.ok(big.price > small.price * 3);
  assert.equal(small.price, 8000000 + 3000000 + 800000 + 1000000);
  assert.equal(small.cost, 5000000 + 2000000 + 500000 + 600000);
  close(S.margin(small.price, small.cost), (12800000 - 8100000) / 12800000, 1e-9);
});

test('G7 sizeSystem end to end is deterministic and monotonic in load', () => {
  const catalog = {
    inverters: [{ id: '2kva', ratedVa: 2000, surgeVa: 4000, systemV: 24, costKobo: 1, ...INV }, { id: '5kva', ratedVa: 5000, surgeVa: 10000, systemV: 48, costKobo: 2, ...INV },
                { id: '8kva', ratedVa: 8000, surgeVa: 16000, systemV: 48, costKobo: 3, ...INV }],
    batteries: [{ id: 'li-24v-100', chemistry: 'lifepo4', moduleV: 24, moduleAh: 100, maxDischargeA: 100, costKobo: 100 },
                { id: 'li-48v-100', chemistry: 'lifepo4', moduleV: 48, moduleAh: 100, maxDischargeA: 100, costKobo: 180 }],
    panels: [PANEL], cableTable: [{ csa: 16, ampacity: 130 }, { csa: 35, ampacity: 200 }, { csa: 70, ampacity: 300 }]
  };
  const input = { mode: 'detailed', appliances: HOUSE, window: WIN, chemistry: 'lifepo4', psh: 4.5, offGrid: false, cableLengthM: 3 };
  const a = S.sizeSystem(input, catalog), b = S.sizeSystem(input, catalog);
  assert.deepEqual(a, b);
  assert.equal(a.ok, true);
  const more = S.sizeSystem({ ...input, appliances: [...HOUSE, { name: 'pump', qty: 1, watts: 750, isMotor: true, surgeMult: 5, hoursPerDay: 2, hoursInWindow: 1 }] }, catalog);
  assert.ok(more.reqInv.requiredVA >= a.reqInv.requiredVA);
  assert.ok(more.reqBat.eNominalWh >= a.reqBat.eNominalWh);
  assert.throws(() => S.computeLoads({ appliances: [{ qty: 0, watts: 10, hoursPerDay: 1, hoursInWindow: 1 }], window: WIN }), S.ValidationError);
});

test('sizing invariants hold across a deterministic range of loads and array limits', () => {
  for (const watts of [25, 60, 125, 300, 750, 1200]) {
    const base = S.computeLoads({ appliances: HOUSE, window: WIN });
    const withAddedLoad = S.computeLoads({ appliances: [...HOUSE, { name: 'Added load', qty: 1, watts, hoursPerDay: 2, hoursInWindow: 2 }], window: WIN });
    const baseDesign = S.requiredInverter(base);
    const addedDesign = S.requiredInverter(withAddedLoad);
    assert.ok(addedDesign.requiredVA >= baseDesign.requiredVA, `adding ${watts} W cannot lower required VA`);
    assert.ok(S.requiredBattery(withAddedLoad, 'lifepo4').eNominalWh >= S.requiredBattery(base, 'lifepo4').eNominalWh, `adding ${watts} W cannot lower battery capacity`);
  }

  const load = S.computeLoads({ appliances: HOUSE, window: WIN });
  assert.ok(S.requiredInverter(load, { pf: 0.95 }).requiredVA <= S.requiredInverter(load, { pf: 0.75 }).requiredVA, 'a higher power factor cannot increase required VA');
  const request = S.requiredInverter(load);
  const rejected = S.selectInverter([{ id: 'weak-surge', ratedVa: request.requiredVA, surgeVa: request.requiredSurgeVA - 1, costKobo: 1 }], request);
  assert.equal(rejected.item, null, 'an inverter below the required surge VA is never selected');

  for (const targetWp of [550, 1100, 2200, 3300, 5500]) {
    const designed = S.designArray(targetWp, [PANEL], INV);
    if (!designed.array) continue;
    const vocCold = S.tempAdjust(PANEL.voc, PANEL.tcVoc, S.DEFAULTS.tempColdC);
    const vmpHot = S.tempAdjust(PANEL.vmp, PANEL.tcVmp, S.DEFAULTS.tempCellHotC);
    assert.ok(designed.array.series * vocCold <= INV.vdcMax, 'cold-string open-circuit voltage stays within the inverter maximum');
    assert.ok(designed.array.series * vmpHot >= INV.mpptMin, 'hot-string operating voltage reaches the MPPT minimum');
  }
});

test('browser and server sizing modules produce identical results for the same fixture', () => {
  const browserContext = { globalThis: null };
  browserContext.globalThis = browserContext;
  const source = require('node:fs').readFileSync(require('node:path').join(__dirname, '..', 'shared', 'sizing.js'), 'utf8');
  vm.runInNewContext(source, browserContext);
  const browserSizing = browserContext.SunwiseEngineeringSizing;
  const fixture = { appliances: HOUSE, window: WIN };
  const serverResult = S.computeLoads(fixture);
  const browserResult = browserSizing.computeLoads(fixture);
  assert.deepEqual(JSON.parse(JSON.stringify(browserResult)), JSON.parse(JSON.stringify(serverResult)));
});

test('U1 phone normalisation and WhatsApp link', () => {
  for (const x of ['0803 123 4567', '+234 803 123 4567', '8031234567', '2348031234567']) assert.equal(U.normalizeNgPhone(x), '2348031234567');
  assert.equal(U.normalizeNgPhone('12345'), null);
  assert.equal(U.whatsappLink('08031234567', 'Hi & bye'), 'https://wa.me/2348031234567?text=Hi%20%26%20bye');
});

test('U2 fee and unit economics match the plan example', () => {
  assert.equal(U.feeKobo(500000000, 75), 3750000); // ₦5,000,000 at 0.75% = ₦37,500
  const r = U.revenuePerInstallerPerMonth({ jobsPerMonth: 4, avgJobKobo: 250000000, collectedShare: 0.5, feeBps: 75, proKoboPerMonth: 1500000 });
  assert.equal(r.fee, 3750000); assert.equal(r.total, 5250000); // ₦52,500 per month
  assert.equal(U.splitPayment({ amountKobo: 100000, bps: 100, providerFeeKobo: 1500 }).installerNet, 97500);
});

test('U3 plan limit and reminders', () => {
  assert.equal(U.canCreateProject('free', 3).allowed, false);
  assert.equal(U.canCreateProject('free', 2).allowed, true);
  assert.equal(U.canCreateProject('pro', 500).allowed, true);
  const base = { dueDate: '2026-12-01', balanceKobo: 1, sentOffsets: [] };
  assert.equal(U.nextReminderOffset({ ...base, today: '2026-11-29' }), -3);
  assert.equal(U.nextReminderOffset({ ...base, today: '2026-12-05', sentOffsets: [-3, 0] }), 3);
  assert.equal(U.nextReminderOffset({ ...base, today: '2026-12-05', sentOffsets: [-3, 0, 3] }), null);
  assert.equal(U.nextReminderOffset({ ...base, today: '2026-12-20', balanceKobo: 0 }), null);
});

test('U4 transfer matching proposes only when confident', () => {
  const cands = [{ stageId: 'a', balanceKobo: 45000000, referenceCode: 'INV-0003-S2', customerName: 'Bello Amina' },
                 { stageId: 'b', balanceKobo: 30000000, referenceCode: 'INV-0004-S1', customerName: 'Okoro Chidi' }];
  const hit = U.matchTransfer({ amountKobo: 45000000, reference: 'payment inv-0003-s2', senderName: 'AMINA BELLO' }, cands);
  assert.equal(hit.confident, true); assert.equal(hit.proposal.stageId, 'a');
  const amb = U.matchTransfer({ amountKobo: 1, reference: '', senderName: 'Unknown' }, cands);
  assert.equal(amb.confident, false);
});
