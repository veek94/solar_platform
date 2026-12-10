(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  if (root) root.SunwiseEngineeringSizing = api;
})(typeof globalThis === 'object' ? globalThis : this, function () {
  'use strict';
// sizing.js — pure functions. No DOM, no globals, no Date.now(), no I/O.
// Runs unchanged in the browser and in Node (the server recomputes with this same file).
// Units: watts (W), volt-amps (VA), watt-hours (Wh), volts (V), amps (A), mm², kobo (integer money).

const SIZING_VERSION = '1.0.0';

// Every default is an editable starting value. Show them under "Advanced" and
// store the values actually used on every quote version (assumptions snapshot).
const DEFAULTS = Object.freeze({
  pf: 0.8,                  // inverter power factor used to convert W to VA (conservative)
  headroom: 1.25,           // safety multiplier on required VA
  inverterEfficiency: 0.90, // DC->AC efficiency used for battery energy
  performanceRatio: 0.75,   // PV system losses (soiling, temperature, wiring, MPPT)
  roundTripEfficiency: 0.90,// battery round trip, applied to energy cycled through the battery
  dod: Object.freeze({ lifepo4: 0.80, agm: 0.50, gel: 0.50, tubular: 0.50 }), // usable depth of discharge
  ageingMargin: 1.0,        // >1 oversizes battery for end-of-life; 1.0 = off
  tempColdC: 10,            // coldest expected cell temp (raises Voc) — conservative placeholder
  tempCellHotC: 70,         // hottest expected cell temp (lowers Vmp) — conservative placeholder
  breakerFactor: 1.25,      // breaker >= 125% of continuous current
  dcVoltDropMax: 0.03,      // max DC voltage drop as a fraction of system voltage
  copperResistivity: 0.0206 // ohm*mm²/m for copper at ~70 °C
});

// Placeholder surge multipliers (starting current / running current). Replace with
// nameplate data when available. isMotor appliances use these if the user gives none.
const SURGE_DEFAULTS = Object.freeze({
  refrigerator: 5, freezer: 5, water_pump: 5, ac_standard: 5, ac_inverter: 2,
  washing_machine: 3, fan: 2, other_motor: 3
});

const BREAKER_SIZES_A = Object.freeze([6, 10, 16, 20, 25, 32, 40, 50, 63, 80, 100, 125, 160, 200, 250, 315, 400]);
const CABLE_CSA_MM2 = Object.freeze([1.5, 2.5, 4, 6, 10, 16, 25, 35, 50, 70, 95, 120]);

// Backup-window load buckets (hour of day). Flat profile reproduces "total / 24 h".
const BUCKETS = Object.freeze({ night: [0, 6], day: [6, 18], evening: [18, 24] });
const FLAT_PROFILE = Object.freeze({ night: 0.25, day: 0.5, evening: 0.25 });

class ValidationError extends Error {
  constructor(message, field) { super(message); this.name = 'ValidationError'; this.field = field; }
}

function num(v, field, { min = -Infinity, max = Infinity } = {}) {
  if (typeof v !== 'number' || !Number.isFinite(v) || v < min || v > max) {
    throw new ValidationError(`${field} must be a finite number in [${min}, ${max}]`, field);
  }
  return v;
}

const roundUpToStandard = (value, list) => list.find((s) => s >= value) ?? null;

// ---------- Backup window and load profile ----------

// Returns the list of whole hours (0-23) inside a window. end may wrap past midnight.
// start === end means the full 24 hours. end = 24 is allowed (e.g. 18 -> 24).
function windowHours(start, end) {
  num(start, 'window.start', { min: 0, max: 23 });
  num(end, 'window.end', { min: 0, max: 24 });
  if (!Number.isInteger(start) || !Number.isInteger(end)) throw new ValidationError('window hours must be whole numbers', 'window');
  const len = (((end - start) % 24) + 24) % 24 || 24;
  return Array.from({ length: len }, (_, i) => (start + i) % 24);
}

function hourlyFromProfile(dailyWh, profile = FLAT_PROFILE) {
  const sum = profile.night + profile.day + profile.evening;
  if (Math.abs(sum - 1) > 1e-6) throw new ValidationError('profile shares must sum to 1', 'profile');
  const out = new Array(24).fill(0);
  for (const [name, [a, b]] of Object.entries(BUCKETS)) {
    for (let h = a; h < b; h++) out[h] = (dailyWh * profile[name]) / (b - a);
  }
  return out;
}

// Share of daily energy consumed outside daylight hours (supplied by the battery on an off-grid system).
const batteryShareFromProfile = (profile = FLAT_PROFILE) => profile.night + profile.evening;

// ---------- Loads ----------

// Detailed mode: one row per appliance.
// a = { name, qty, watts, useFactor=1, dutyCycle=1, isMotor=false, surgeMult, hoursPerDay, hoursInWindow }
//   useFactor: share of the appliance running at the same moment (peak sizing)
//   dutyCycle: share of time actually drawing power while "on" (energy sizing, e.g. fridge compressor)
function computeLoads({ appliances, window }) {
  const hrs = windowHours(window.start, window.end);
  let runningW = 0, surgeExtraW = 0, dailyWh = 0, backupWh = 0;
  appliances.forEach((a, i) => {
    const f = (k) => `appliances[${i}].${k}`;
    const qty = num(a.qty, f('qty'), { min: 1 });
    const watts = num(a.watts, f('watts'), { min: 0 });
    const useFactor = num(a.useFactor ?? 1, f('useFactor'), { min: 0, max: 1 });
    const duty = num(a.dutyCycle ?? 1, f('dutyCycle'), { min: 0, max: 1 });
    const hpd = num(a.hoursPerDay, f('hoursPerDay'), { min: 0, max: 24 });
    const hiw = num(a.hoursInWindow, f('hoursInWindow'), { min: 0, max: hrs.length });
    runningW += qty * watts * useFactor;
    if (a.isMotor) {
      const sm = num(a.surgeMult, f('surgeMult'), { min: 1 });
      surgeExtraW = Math.max(surgeExtraW, watts * (sm - 1)); // one motor starts while the rest run
    }
    dailyWh += qty * watts * duty * hpd;
    backupWh += qty * watts * duty * hiw;
  });
  return { runningW, surgeExtraW, peakW: runningW + surgeExtraW, dailyWh, backupWh };
}

// Aggregate mode: the installer only knows total daily energy and peak.
function computeLoadsAggregate({ dailyWh, runningW, surgeExtraW = 0, profile = FLAT_PROFILE, window }) {
  num(dailyWh, 'dailyWh', { min: 0 }); num(runningW, 'runningW', { min: 0 });
  const hourly = hourlyFromProfile(dailyWh, profile);
  const backupWh = windowHours(window.start, window.end).reduce((s, h) => s + hourly[h], 0);
  return { runningW, surgeExtraW, peakW: runningW + surgeExtraW, dailyWh, backupWh };
}

// ---------- Inverter ----------

function requiredInverter({ runningW, surgeExtraW }, a = {}) {
  const pf = num(a.pf ?? DEFAULTS.pf, 'pf', { min: 0.1, max: 1 });
  const headroom = num(a.headroom ?? DEFAULTS.headroom, 'headroom', { min: 1 });
  const peakW = runningW + surgeExtraW;
  return {
    requiredVA: (peakW / pf) * headroom,  // rated VA the inverter must meet
    requiredSurgeVA: peakW / pf           // surge VA the inverter must meet (compared in VA, not W)
  };
}

// inverters: [{ id, ratedVa, surgeVa, costKobo, ... }] -> smallest that satisfies both, ties by cost.
function selectInverter(inverters, req) {
  const ok = inverters.filter((i) => i.ratedVa >= req.requiredVA && i.surgeVa >= req.requiredSurgeVA);
  if (!ok.length) return { item: null, reason: 'no catalog inverter meets rated VA and surge VA' };
  ok.sort((x, y) => x.ratedVa - y.ratedVa || x.costKobo - y.costKobo);
  return { item: ok[0], reason: null };
}

// ---------- Battery ----------

function requiredBattery({ backupWh }, chemistry, a = {}) {
  const dod = num(a.dod ?? DEFAULTS.dod[chemistry], `dod[${chemistry}]`, { min: 0.1, max: 1 });
  const eff = num(a.inverterEfficiency ?? DEFAULTS.inverterEfficiency, 'inverterEfficiency', { min: 0.5, max: 1 });
  const age = num(a.ageingMargin ?? DEFAULTS.ageingMargin, 'ageingMargin', { min: 1 });
  const eDcWh = backupWh / eff;
  return { eDcWh, eNominalWh: (eDcWh / dod) * age, dod, eff };
}

// module = { moduleV, moduleAh, maxDischargeA }. systemV comes from the chosen inverter.
function buildBatteryBank({ eNominalWh, systemV, module, invDcCurrentA }) {
  if (systemV % module.moduleV !== 0) return { bank: null, reason: `module ${module.moduleV} V does not divide system ${systemV} V` };
  const series = systemV / module.moduleV;
  const parallelEnergy = Math.ceil(eNominalWh / (systemV * module.moduleAh));
  const parallelCurrent = Math.ceil(invDcCurrentA / module.maxDischargeA);
  const parallel = Math.max(1, parallelEnergy, parallelCurrent);
  return {
    bank: { series, parallel, modules: series * parallel, actualWh: series * parallel * module.moduleV * module.moduleAh,
            limitedBy: parallelCurrent > parallelEnergy ? 'discharge current' : 'energy' },
    reason: null
  };
}

// ---------- PV array ----------

function requiredPvWp({ dailyWh }, { psh, batteryShare = 0 }, a = {}) {
  num(psh, 'psh', { min: 0.5, max: 8 });
  const pr = num(a.performanceRatio ?? DEFAULTS.performanceRatio, 'performanceRatio', { min: 0.3, max: 1 });
  const rt = num(a.roundTripEfficiency ?? DEFAULTS.roundTripEfficiency, 'roundTripEfficiency', { min: 0.5, max: 1 });
  const effectiveWh = dailyWh * ((1 - batteryShare) + batteryShare / rt);
  return effectiveWh / (psh * pr);
}

const tempAdjust = (v, tc, tC) => v * (1 + tc * (tC - 25));

// panel = { id, wp, voc, vmp, isc, tcVoc, tcVmp }   (tc as fraction per °C, negative, e.g. -0.0025)
// inverter = { vdcMax, mpptMin, mpptMax, nMppt, maxIscPerMppt, maxPvInputW }
function designArray(targetWp, panels, inverter, a = {}) {
  const tCold = a.tempColdC ?? DEFAULTS.tempColdC;
  const tHot = a.tempCellHotC ?? DEFAULTS.tempCellHotC;
  const rejected = [];
  let best = null;
  for (const p of panels) {
    const vocCold = tempAdjust(p.voc, p.tcVoc, tCold);
    const vmpHot = tempAdjust(p.vmp, p.tcVmp ?? p.tcVoc, tHot);
    const vmpCold = tempAdjust(p.vmp, p.tcVmp ?? p.tcVoc, tCold);
    const nMin = Math.ceil(inverter.mpptMin / vmpHot);
    const nMax = Math.floor(inverter.vdcMax / vocCold);
    if (nMin > nMax) { rejected.push({ panel: p.id, reason: `no series count: need >= ${nMin}, max ${nMax}` }); continue; }
    const stringsPerMppt = Math.floor(inverter.maxIscPerMppt / p.isc);
    const mMax = stringsPerMppt * inverter.nMppt;
    if (mMax < 1) { rejected.push({ panel: p.id, reason: 'Isc exceeds inverter MPPT current limit' }); continue; }
    for (let n = nMin; n <= nMax; n++) {
      const mT = Math.round(targetWp / (n * p.wp));
      for (let m = Math.max(1, mT - 1); m <= Math.min(mMax, mT + 1); m++) {
        const arrayWp = n * m * p.wp;
        if (arrayWp > inverter.maxPvInputW) continue;
        const dev = (arrayWp - targetWp) / targetWp;
        const score = dev < 0 ? -2 * dev : dev; // undersizing counts double
        const warnings = [];
        if (n * vmpCold > inverter.mpptMax) warnings.push('Vmp at cold temperature exceeds MPPT window: output may clip');
        if (!best || score < best.score) best = { panel: p.id, series: n, parallel: m, panels: n * m, arrayWp, score, vocColdString: n * vocCold, warnings };
      }
    }
  }
  return best ? { array: best, rejected } : { array: null, rejected };
}

// ---------- Protection and cable ----------

function breakerFor(continuousA, a = {}) {
  const factor = a.breakerFactor ?? DEFAULTS.breakerFactor;
  const need = continuousA * factor;
  return { requiredA: need, standardA: roundUpToStandard(need, BREAKER_SIZES_A) };
}

// cableTable = [{ csa, ampacity }] supplied from the applicable standard by a qualified engineer.
function cableFor({ currentA, lengthOneWayM, systemV, breakerA, cableTable }, a = {}) {
  const rho = a.copperResistivity ?? DEFAULTS.copperResistivity;
  const dropV = (a.dcVoltDropMax ?? DEFAULTS.dcVoltDropMax) * systemV;
  const csaDrop = (2 * rho * lengthOneWayM * currentA) / dropV;
  const pick = [...cableTable].sort((x, y) => x.csa - y.csa).find((c) => c.csa >= csaDrop && c.ampacity >= breakerA);
  return { minCsaForDropMm2: csaDrop, chosen: pick ?? null };
}

// ---------- Cost and margin (integer kobo) ----------

// rates = { callout:{cost,price}, perKwp:{...}, perKva:{...}, perKwh:{...} } all in kobo
function installationCost(rates, { arrayKwp, inverterKva, batteryKwh }) {
  const line = (k, q) => ({ cost: Math.round(rates[k].cost * q), price: Math.round(rates[k].price * q) });
  const parts = [line('callout', 1), line('perKwp', arrayKwp), line('perKva', inverterKva), line('perKwh', batteryKwh)];
  return parts.reduce((t, p) => ({ cost: t.cost + p.cost, price: t.price + p.price }), { cost: 0, price: 0 });
}

const margin = (priceKobo, costKobo) => (priceKobo > 0 ? (priceKobo - costKobo) / priceKobo : 0);

// ---------- Orchestrator ----------

// input   = { mode:'detailed'|'aggregate', appliances?, aggregate?, window:{start,end}, chemistry, profile?, psh, offGrid?, cableLengthM }
// catalog = { inverters, batteries, panels, cableTable, rates }
function sizeSystem(input, catalog, assumptions = {}) {
  const warnings = [];
  const loads = input.mode === 'aggregate'
    ? computeLoadsAggregate({ ...input.aggregate, profile: input.profile, window: input.window })
    : computeLoads({ appliances: input.appliances, window: input.window });

  const reqInv = requiredInverter(loads, assumptions);
  const inv = selectInverter(catalog.inverters, reqInv);
  if (!inv.item) return { ok: false, error: inv.reason, loads, reqInv, sizingVersion: SIZING_VERSION };

  const reqBat = requiredBattery(loads, input.chemistry, assumptions);
  const invDcCurrentA = (inv.item.ratedVa * (assumptions.pf ?? DEFAULTS.pf)) / (reqBat.eff * inv.item.systemV);
  let bank = null;
  for (const b of catalog.batteries.filter((x) => x.chemistry === input.chemistry)) {
    const r = buildBatteryBank({ eNominalWh: reqBat.eNominalWh, systemV: inv.item.systemV, module: b, invDcCurrentA });
    if (r.bank && (!bank || r.bank.modules * b.costKobo < bank.cost)) bank = { ...r.bank, battery: b.id, cost: r.bank.modules * b.costKobo };
  }
  if (!bank) warnings.push('no catalog battery fits this inverter voltage and chemistry');

  const batteryShare = input.offGrid ? batteryShareFromProfile(input.profile ?? FLAT_PROFILE) : 0;
  const targetWp = requiredPvWp(loads, { psh: input.psh, batteryShare }, assumptions);
  const arr = designArray(targetWp, catalog.panels, inv.item, assumptions);
  if (!arr.array) warnings.push('no valid PV array layout for this inverter');
  else warnings.push(...arr.array.warnings);

  const breakerDcA = invDcCurrentA;
  const breaker = breakerFor(breakerDcA, assumptions);
  const cable = cableFor({ currentA: breakerDcA, lengthOneWayM: input.cableLengthM, systemV: inv.item.systemV,
                           breakerA: breaker.standardA, cableTable: catalog.cableTable }, assumptions);
  warnings.push('Verify breaker, cable and string layout on site against local rules (IEC 60364-7-712).');

  const install = catalog.rates && arr.array && bank
    ? installationCost(catalog.rates, { arrayKwp: arr.array.arrayWp / 1000, inverterKva: inv.item.ratedVa / 1000, batteryKwh: bank.actualWh / 1000 })
    : null;

  return {
    ok: true, sizingVersion: SIZING_VERSION,
    assumptions: { ...DEFAULTS, ...assumptions, psh: input.psh, batteryShare },
    loads, reqInv, inverter: inv.item, reqBat, bank, targetWp, array: arr.array, arrayRejected: arr.rejected,
    breaker, cable, install, warnings
  };
}

  return { SIZING_VERSION, DEFAULTS, SURGE_DEFAULTS, BREAKER_SIZES_A, CABLE_CSA_MM2, BUCKETS, FLAT_PROFILE, ValidationError, num, roundUpToStandard, windowHours, hourlyFromProfile, batteryShareFromProfile, computeLoads, computeLoadsAggregate, requiredInverter, selectInverter, requiredBattery, buildBatteryBank, requiredPvWp, tempAdjust, designArray, breakerFor, cableFor, installationCost, margin, sizeSystem };
});
