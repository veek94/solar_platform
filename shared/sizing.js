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
const DESIGN_SIZING_VERSION = '4.0.0';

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

// Name-based defaults are a planning aid only. Manufacturer starting-current
// data or a qualified installer's measured value takes precedence.
function inferredSurgeMultiplier(name) {
  const value = String(name || '').toLowerCase();
  if (/refrigerator|fridge|freezer|water pump|borehole|compressor/.test(value)) return 5;
  if (/inverter.?ac|inverter air/.test(value)) return 2;
  // Generic AC names use the conservative standard-unit default. Inverter AC
  // is handled above; nameplate starting-current data should override either.
  if (/air.?condition/.test(value)) return SURGE_DEFAULTS.ac_standard;
  if (/washing machine|washer/.test(value)) return SURGE_DEFAULTS.washing_machine;
  if (/fan/.test(value)) return 2;
  return 0;
}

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

// Recovery starts after the modeled outage. Ordinary consumption during the
// recovery period is supplied once, alongside charging from that earlier event.
function pvRecoveryPlan(loads, { psh, batteryShare = 0 }, a = {}) {
  const recoveryDays = 1;
  const performanceRatio = a.performanceRatio ?? DEFAULTS.performanceRatio;
  const roundTripEfficiency = a.roundTripEfficiency ?? DEFAULTS.roundTripEfficiency;
  const ordinaryWp = requiredPvWp(loads, { psh, batteryShare }, a);
  const outageRechargeWh = loads.backupWh / roundTripEfficiency;
  const yieldPerWp = psh * performanceRatio;
  const ordinaryWh = ordinaryWp * yieldPerWp;
  return {
    recoveryDays, ordinaryWh, outageRechargeWh, yieldPerWp,
    requiredWp: ordinaryWp + outageRechargeWh / (recoveryDays * yieldPerWp)
  };
}

const tempAdjust = (v, tc, tC) => v * (1 + tc * (tC - 25));

// panel = { id, wp, voc, vmp, isc, tcVoc, tcVmp }   (tc as fraction per °C, negative, e.g. -0.0025)
// inverter = { vdcMax, mpptMin, mpptMax, nMppt, maxIscPerMppt, maxPvInputW }
function designArray(targetWp, panels, inverter, a = {}) {
  const tCold = a.tempColdC ?? DEFAULTS.tempColdC;
  const tHot = a.tempCellHotC ?? DEFAULTS.tempCellHotC;
  const rejected = [];
  let best = null;
  const mpptCount = Number(inverter.nMppt);
  const maxIscPerMppt = Number(inverter.maxIscPerMppt);
  if (!Number.isInteger(mpptCount) || mpptCount < 1 || !Number.isFinite(maxIscPerMppt) || maxIscPerMppt <= 0) {
    return { array: null, rejected: panels.map(panel => ({ panel: panel.id, reason: 'inverter MPPT count or per-MPPT current limit is missing' })) };
  }
  for (const p of panels) {
    const panelIscA = Number(p.isc);
    if (!Number.isFinite(panelIscA) || panelIscA <= 0) {
      rejected.push({ panel: p.id, reason: 'panel short-circuit current is missing' });
      continue;
    }
    const vocCold = tempAdjust(p.voc, p.tcVoc, tCold);
    const vmpHot = tempAdjust(p.vmp, p.tcVmp ?? p.tcVoc, tHot);
    const vmpCold = tempAdjust(p.vmp, p.tcVmp ?? p.tcVoc, tCold);
    const nMin = Math.ceil(inverter.mpptMin / vmpHot);
    const nMax = Math.floor(inverter.vdcMax / vocCold);
    if (nMin > nMax) { rejected.push({ panel: p.id, reason: `no series count: need >= ${nMin}, max ${nMax}` }); continue; }
    const stringsPerMppt = Math.floor(maxIscPerMppt / panelIscA);
    const mMax = stringsPerMppt * mpptCount;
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
        const baseStringsPerMppt = Math.floor(m / mpptCount);
        const extraStrings = m % mpptCount;
        const mpptAllocation = Array.from({ length: mpptCount }, (_, index) => {
          const parallelStrings = baseStringsPerMppt + (index < extraStrings ? 1 : 0);
          return parallelStrings ? {
            mppt: index + 1,
            parallelStrings,
            arrayIscA: parallelStrings * panelIscA
          } : null;
        }).filter(Boolean);
        if (mpptAllocation.some(input => input.arrayIscA > maxIscPerMppt)) continue;
        if (!best || score < best.score) best = {
          panel: p.id, series: n, parallel: m, panels: n * m, arrayWp, score,
          vocColdString: n * vocCold, mpptAllocation, warnings
        };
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

// ---------- Quote-design adapter ----------

// This is the one shared calculation path used by browser previews and server
// recomputation. Keep these settings free of DOM, storage, and clock access.
const DEFAULT_SIZING_PARAMS = Object.freeze({
  inverterPowerFactorPct: 80,
  inverterMarginPct: 25,
  inverterEfficiencyPct: 90,
  batteryUsablePct: 80,
  pvPerformancePct: 75,
  minInverter: 0.8,
  minBattery: 2,
  minPv: 0.55,
  inverterStep: 0.5,
  batteryStep: 0.5,
  pvStep: 0.5
});

function isSizingParamsValid(params) {
  if (!params || typeof params !== 'object') return false;
  if (!Object.keys(DEFAULT_SIZING_PARAMS).every(key => Number.isFinite(Number(params[key])))) return false;
  return params.inverterPowerFactorPct > 0 && params.inverterPowerFactorPct <= 100
    && params.inverterMarginPct >= 0 && params.inverterMarginPct <= 200
    && params.inverterEfficiencyPct >= 50 && params.inverterEfficiencyPct <= 100
    && params.pvPerformancePct > 0 && params.pvPerformancePct <= 100
    && params.batteryUsablePct > 0 && params.batteryUsablePct <= 100
    && params.minInverter >= 0 && params.minBattery >= 0 && params.minPv >= 0
    && params.inverterStep > 0 && params.batteryStep > 0 && params.pvStep > 0;
}

function normalizeSizingDefaults(saved = {}, version = null) {
  const legacy = saved && typeof saved === 'object' && !Array.isArray(saved) ? saved : {};
  const values = { ...DEFAULT_SIZING_PARAMS, ...legacy };
  if (!version) {
    if (Number(legacy.inverterPowerFactorPct) === 100) values.inverterPowerFactorPct = DEFAULT_SIZING_PARAMS.inverterPowerFactorPct;
    if (!Number.isFinite(Number(legacy.inverterEfficiencyPct))) values.inverterEfficiencyPct = DEFAULT_SIZING_PARAMS.inverterEfficiencyPct;
  }
  if (!isSizingParamsValid(values)) return { ...DEFAULT_SIZING_PARAMS };
  if (Number(legacy.minInverter) === 0 && Number(legacy.minBattery) === 0 && Number(legacy.minPv) === 0) {
    values.minInverter = DEFAULT_SIZING_PARAMS.minInverter;
    values.minBattery = DEFAULT_SIZING_PARAMS.minBattery;
    values.minPv = DEFAULT_SIZING_PARAMS.minPv;
  }
  return values;
}

function designAssumptions(params) {
  return {
    pf: Number(params.inverterPowerFactorPct) / 100,
    headroom: 1 + Number(params.inverterMarginPct) / 100,
    inverterEfficiency: Number(params.inverterEfficiencyPct) / 100,
    performanceRatio: Number(params.pvPerformancePct) / 100,
    dod: Number(params.batteryUsablePct) / 100
  };
}

function designFromLoads(loads, peakSunHours, params, batteryShare = 0) {
  const a = designAssumptions(params);
  const inv = requiredInverter(loads, a);
  const bat = requiredBattery(loads, 'lifepo4', a);
  const recovery = pvRecoveryPlan(loads, { psh: Number(peakSunHours), batteryShare }, a);
  const ceilTo = (value, step) => Math.ceil((value - 1e-9) / step) * step;
  const round = value => +value.toFixed(2);
  const energy = loads.dailyWh / 1000;
  const backupEnergy = loads.backupWh / 1000;
  const peak = loads.peakW / 1000;
  const inverterTarget = inv.requiredVA / 1000;
  const batteryTarget = bat.eNominalWh / 1000;
  const pvTarget = recovery.requiredWp / 1000;
  const pv = round(Math.max(Number(params.minPv), ceilTo(pvTarget, Number(params.pvStep))));
  return {
    sizingVersion: DESIGN_SIZING_VERSION,
    energy: +energy.toFixed(1), backupEnergy: +backupEnergy.toFixed(1), peak: +peak.toFixed(1),
    inverter: round(Math.max(Number(params.minInverter), ceilTo(inverterTarget, Number(params.inverterStep)))),
    battery: round(Math.max(Number(params.minBattery), ceilTo(batteryTarget, Number(params.batteryStep)))),
    pv,
    recovery: {
      sunnyDays: recovery.recoveryDays,
      ordinarySolarKwh: round(recovery.ordinaryWh / 1000),
      rechargeSolarKwh: round(recovery.outageRechargeWh / 1000),
      arrayYieldKwh: round(pv * recovery.yieldPerWp)
    },
    raw: { energy: loads.dailyWh, backupEnergy: loads.backupWh, runningW: loads.runningW, surgeExtraW: loads.surgeExtraW, peak: loads.peakW, inverterTarget, batteryTarget, pvTarget },
    assumptions: { ...DEFAULTS, ...a, psh: Number(peakSunHours), batteryShare }
  };
}

function normalizedDesignContext(context = {}) {
  const window = context.window || { start: 0, end: 24 };
  const source = context.profile || FLAT_PROFILE;
  const profile = {};
  for (const key of ['night', 'day', 'evening']) {
    const value = Number(source[key]);
    if (!Number.isFinite(value) || value < 0 || value > 1) throw new RangeError('Load profile shares must be between 0 and 1.');
    profile[key] = value;
  }
  if (Math.abs(profile.night + profile.day + profile.evening - 1) > 1e-6) throw new RangeError('Load profile shares must sum to 1.');
  return { window, profile };
}

function calculateDesign(appliances, peakSunHours, params = DEFAULT_SIZING_PARAMS, context = {}) {
  if (!Array.isArray(appliances) || appliances.length === 0) throw new TypeError('At least one appliance is required.');
  if (!Number.isFinite(Number(peakSunHours)) || Number(peakSunHours) <= 0) throw new RangeError('Peak sun hours must be greater than zero.');
  if (!isSizingParamsValid(params)) throw new RangeError('Sizing assumptions are invalid.');
  for (const appliance of appliances) {
    const values = ['qty', 'watts', 'hours'];
    if (!appliance || values.some(key => !Number.isFinite(Number(appliance[key])) || Number(appliance[key]) < 0)
      || !Number.isFinite(Number(appliance.backupHours ?? 0)) || Number(appliance.backupHours ?? 0) < 0) {
      throw new RangeError('Appliance quantity, wattage, and hours must be non-negative numbers.');
    }
    if (!Number.isFinite(Number(appliance.useFactor ?? 1)) || Number(appliance.useFactor ?? 1) < 0 || Number(appliance.useFactor ?? 1) > 1
      || !Number.isFinite(Number(appliance.dutyCycle ?? 1)) || Number(appliance.dutyCycle ?? 1) < 0 || Number(appliance.dutyCycle ?? 1) > 1) {
      throw new RangeError('Appliance use factor and duty cycle must be between 0 and 1.');
    }
  }
  const normalized = appliances.map((item, i) => ({
    name: item.name || `Appliance ${i + 1}`, qty: Number(item.qty), watts: Number(item.watts),
    useFactor: Number(item.useFactor ?? 1), dutyCycle: Number(item.dutyCycle ?? 1),
    isMotor: !!item.isMotor, surgeMult: item.isMotor ? Number(item.surgeMult || 1) : 1,
    hoursPerDay: Number(item.hours), hoursInWindow: Number(item.backupHours ?? 0)
  }));
  const normalizedContext = normalizedDesignContext(context);
  const loads = computeLoads({ appliances: normalized, window: normalizedContext.window });
  const batteryShare = context.offGrid ? batteryShareFromProfile(normalizedContext.profile) : 0;
  return designFromLoads(loads, peakSunHours, params, batteryShare);
}

function calculateAggregateLoadDesign(load, peakSunHours, params = DEFAULT_SIZING_PARAMS, context = {}) {
  const dailyEnergyKwh = Number(load?.dailyEnergyKwh);
  const peakLoadKw = Number(load?.peakLoadKw);
  const backupHours = Number(load?.backupHours);
  if (![dailyEnergyKwh, peakLoadKw, backupHours].every(Number.isFinite)
    || dailyEnergyKwh <= 0 || peakLoadKw <= 0 || backupHours < 1 || backupHours > 24
    || dailyEnergyKwh > peakLoadKw * 24) {
    throw new RangeError('Enter valid daily energy, peak load, and backup duration values.');
  }
  if (!Number.isFinite(Number(peakSunHours)) || Number(peakSunHours) <= 0) throw new RangeError('Peak sun hours must be greater than zero.');
  if (!isSizingParamsValid(params)) throw new RangeError('Sizing assumptions are invalid.');
  const normalizedContext = normalizedDesignContext(context);
  const loads = computeLoadsAggregate({
    dailyWh: dailyEnergyKwh * 1000,
    runningW: peakLoadKw * 1000,
    window: normalizedContext.window,
    profile: normalizedContext.profile
  });
  if (load.backupLoadKw != null) {
    const backupLoadKw = num(Number(load.backupLoadKw), 'backupLoadKw', { min: 0, max: peakLoadKw });
    loads.backupWh = backupLoadKw * backupHours * 1000;
  }
  const batteryShare = context.offGrid ? batteryShareFromProfile(normalizedContext.profile) : 0;
  return designFromLoads(loads, peakSunHours, params, batteryShare);
}

// ---------- Catalog-backed full-system orchestrator ----------

// input   = { mode:'detailed'|'aggregate', appliances?, aggregate?, window:{start,end}, chemistry, profile?, psh, offGrid?, cableLengthM }
// catalog = { inverters, batteries, panels, cableTable, rates }
function sizeSystem(input, catalog, assumptions = {}) {
  const warnings = [];
  let loads;
  if (input.loads && typeof input.loads === 'object') {
    const values = ['runningW', 'surgeExtraW', 'dailyWh', 'backupWh'].map(key => Number(input.loads[key]));
    if (values.some(value => !Number.isFinite(value) || value < 0)) throw new ValidationError('precomputed loads must contain finite, non-negative runningW, surgeExtraW, dailyWh, and backupWh values', 'loads');
    const [runningW, surgeExtraW, dailyWh, backupWh] = values;
    loads = { runningW, surgeExtraW, peakW: runningW + surgeExtraW, dailyWh, backupWh };
  } else {
    loads = input.mode === 'aggregate'
      ? computeLoadsAggregate({ ...input.aggregate, profile: input.profile, window: input.window })
      : computeLoads({ appliances: input.appliances, window: input.window });
  }

  const reqInv = requiredInverter(loads, assumptions);
  if (input.minimumInverterVA != null) reqInv.requiredVA = Math.max(reqInv.requiredVA, num(Number(input.minimumInverterVA), 'minimumInverterVA', { min: 0 }));
  if (input.minimumSurgeVA != null) reqInv.requiredSurgeVA = Math.max(reqInv.requiredSurgeVA, num(Number(input.minimumSurgeVA), 'minimumSurgeVA', { min: 0 }));
  const inv = selectInverter(catalog.inverters, reqInv);
  if (!inv.item) return { ok: false, error: inv.reason, loads, reqInv, sizingVersion: SIZING_VERSION };

  const reqBat = requiredBattery(loads, input.chemistry, assumptions);
  if (input.minimumBatteryWh != null) reqBat.eNominalWh = Math.max(reqBat.eNominalWh, num(Number(input.minimumBatteryWh), 'minimumBatteryWh', { min: 0 }));
  const invDcCurrentA = (inv.item.ratedVa * (assumptions.pf ?? DEFAULTS.pf)) / (reqBat.eff * inv.item.systemV);
  let bank = null;
  for (const b of catalog.batteries.filter((x) => x.chemistry === input.chemistry)) {
    const r = buildBatteryBank({ eNominalWh: reqBat.eNominalWh, systemV: inv.item.systemV, module: b, invDcCurrentA });
    if (r.bank && (!bank || r.bank.modules * b.costKobo < bank.cost)) bank = { ...r.bank, battery: b.id, cost: r.bank.modules * b.costKobo };
  }
  if (!bank) warnings.push('no catalog battery fits this inverter voltage and chemistry');

  const batteryShare = Number.isFinite(Number(input.batteryShare))
    ? num(Number(input.batteryShare), 'batteryShare', { min: 0, max: 1 })
    : input.offGrid ? batteryShareFromProfile(input.profile ?? FLAT_PROFILE) : 0;
  const recovery = pvRecoveryPlan(loads, { psh: input.psh, batteryShare }, assumptions);
  const calculatedTargetWp = recovery.requiredWp;
  const targetWp = input.minimumPvWp == null ? calculatedTargetWp : Math.max(calculatedTargetWp, num(Number(input.minimumPvWp), 'minimumPvWp', { min: 0 }));
  const arr = designArray(targetWp, catalog.panels, inv.item, assumptions);
  if (!arr.array) warnings.push('no valid PV array layout for this inverter');
  else {
    warnings.push(...arr.array.warnings);
    if (arr.array.arrayWp + 1e-9 < recovery.requiredWp) {
      warnings.push('This array falls short of the solar recovery target. Review panel count, allow additional sunny days, or verify a compatible grid charger.');
    }
  }

  let pvProtection = null;
  if (arr.array) {
    const selectedPanel = catalog.panels.find((panel) => panel.id === arr.array.panel);
    if (selectedPanel && Number.isFinite(Number(selectedPanel.isc)) && Number(selectedPanel.isc) > 0) {
      const arrayIscA = Number(selectedPanel.isc) * arr.array.parallel;
      const pvBreaker = breakerFor(arrayIscA, assumptions);
      pvProtection = {
        panelId: selectedPanel.id,
        panelIscA: Number(selectedPanel.isc),
        seriesPanels: arr.array.series,
        parallelStrings: arr.array.parallel,
        arrayIscA,
        mpptAllocation: arr.array.mpptAllocation,
        requiredA: pvBreaker.requiredA,
        standardA: pvBreaker.standardA,
        minimumVoltageV: arr.array.vocColdString,
        breakerFactor: assumptions.breakerFactor ?? DEFAULTS.breakerFactor
      };
      warnings.push('Preliminary PV array breaker estimate uses panel Isc × parallel strings and the stored cold-weather Voc assumption. Confirm module maximum series-fuse rating, string/MPPT layout, DC switching suitability, conductor sizing, fault current, and local requirements with a qualified engineer.');
    }
  }

  let breaker = null, cable = null;
  if (Number.isFinite(Number(input.cableLengthM)) && Number(input.cableLengthM) >= 0 && Array.isArray(catalog.cableTable) && catalog.cableTable.length) {
    const breakerDcA = invDcCurrentA;
    breaker = breakerFor(breakerDcA, assumptions);
    cable = cableFor({ currentA: breakerDcA, lengthOneWayM: Number(input.cableLengthM), systemV: inv.item.systemV,
                       breakerA: breaker.standardA, cableTable: catalog.cableTable }, assumptions);
    warnings.push('Verify battery-side breaker, cable, PV string protection and layout against local rules and the actual installation.');
  } else {
    warnings.push('Cable run length and an engineer-approved ampacity table are not available; cable and battery-side breaker sizing are omitted from this estimate.');
  }

  const install = catalog.rates && arr.array && bank
    ? installationCost(catalog.rates, { arrayKwp: arr.array.arrayWp / 1000, inverterKva: inv.item.ratedVa / 1000, batteryKwh: bank.actualWh / 1000 })
    : null;

  return {
    ok: true, sizingVersion: SIZING_VERSION,
    assumptions: { ...DEFAULTS, ...assumptions, psh: input.psh, batteryShare },
    loads, reqInv, inverter: inv.item, reqBat, bank, targetWp, array: arr.array, arrayRejected: arr.rejected,
    breaker, pvProtection, cable, install, warnings
  };
}

  return { SIZING_VERSION, DESIGN_SIZING_VERSION, DEFAULTS, DEFAULT_SIZING_PARAMS, SURGE_DEFAULTS, inferredSurgeMultiplier, BREAKER_SIZES_A, CABLE_CSA_MM2, BUCKETS, FLAT_PROFILE, ValidationError, num, roundUpToStandard, windowHours, hourlyFromProfile, batteryShareFromProfile, computeLoads, computeLoadsAggregate, requiredInverter, selectInverter, requiredBattery, buildBatteryBank, requiredPvWp, tempAdjust, designArray, breakerFor, cableFor, installationCost, margin, calculateDesign, calculateAggregateLoadDesign, isSizingParamsValid, normalizeSizingDefaults, sizeSystem };
});
