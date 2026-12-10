(function (root, factory) {
  const api = factory(root);
  if (typeof module === 'object' && module.exports) module.exports = api;
  if (root) root.SunwiseSizing = api;
})(typeof globalThis === 'object' ? globalThis : this, function (root) {
  'use strict';
  const engine = root.SunwiseEngineeringSizing || (typeof require === 'function' ? require('./shared/sizing.js') : null);
  if (!engine) throw new Error('The shared Sunwise sizing engine must load before sizing-core.js.');
  const SIZING_VERSION = '3.0.0';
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
    const keys = Object.keys(DEFAULT_SIZING_PARAMS);
    if (!keys.every(key => Number.isFinite(Number(params[key])))) return false;
    return params.inverterPowerFactorPct > 0 && params.inverterPowerFactorPct <= 100
      && params.inverterMarginPct >= 0 && params.inverterMarginPct <= 200
      && params.inverterEfficiencyPct >= 50 && params.inverterEfficiencyPct <= 100
      && params.batteryUsablePct > 0 && params.batteryUsablePct <= 100
      && params.pvPerformancePct > 0 && params.pvPerformancePct <= 100
      && params.minInverter >= 0 && params.minBattery >= 0 && params.minPv >= 0
      && params.inverterStep > 0 && params.batteryStep > 0 && params.pvStep > 0;
  }
  function normalizeSizingDefaults(saved = {}, version = null) {
    saved ||= {};
    const values = { ...DEFAULT_SIZING_PARAMS, ...saved };
    if (!version && Number(saved.inverterPowerFactorPct) === 100) values.inverterPowerFactorPct = 80;
    if (!version && !Number.isFinite(Number(saved.inverterEfficiencyPct))) values.inverterEfficiencyPct = 90;
    if (!isSizingParamsValid(values)) return { ...DEFAULT_SIZING_PARAMS };
    const minimums = ['minInverter', 'minBattery', 'minPv'];
    if (minimums.every(key => Number(saved[key]) === 0)) {
      for (const key of minimums) values[key] = DEFAULT_SIZING_PARAMS[key];
    }
    return values;
  }

  function inferredSurgeMultiplier(name) {
    const value = String(name || '').toLowerCase();
    if (/refrigerator|fridge|freezer|water pump|borehole|compressor/.test(value)) return 5;
    if (/inverter.?ac|inverter air/.test(value)) return 2;
    if (/air.?condition|washing machine|washer/.test(value)) return 3;
    if (/fan/.test(value)) return 2;
    return 0;
  }

  function assumptions(params) {
    return {
      pf: Number(params.inverterPowerFactorPct) / 100,
      headroom: 1 + Number(params.inverterMarginPct) / 100,
      inverterEfficiency: Number(params.inverterEfficiencyPct) / 100,
      performanceRatio: Number(params.pvPerformancePct) / 100,
      dod: Number(params.batteryUsablePct) / 100
    };
  }
  function fromLoads(loads, peakSunHours, params, batteryShare = 0) {
    const a = assumptions(params);
    const inv = engine.requiredInverter(loads, a);
    const bat = engine.requiredBattery(loads, 'lifepo4', a);
    const pv = engine.requiredPvWp(loads, { psh: Number(peakSunHours), batteryShare }, a);
    const ceilTo = (value, step) => Math.ceil((value - 1e-9) / step) * step;
    const round = value => +value.toFixed(2);
    const energy = loads.dailyWh / 1000;
    const backupEnergy = loads.backupWh / 1000;
    const peak = loads.peakW / 1000;
    const inverterTarget = inv.requiredVA / 1000;
    const batteryTarget = bat.eNominalWh / 1000;
    const pvTarget = pv / 1000;
    return {
      sizingVersion: SIZING_VERSION,
      energy: +energy.toFixed(1), backupEnergy: +backupEnergy.toFixed(1), peak: +peak.toFixed(1),
      inverter: round(Math.max(Number(params.minInverter), ceilTo(inverterTarget, Number(params.inverterStep)))),
      battery: round(Math.max(Number(params.minBattery), ceilTo(batteryTarget, Number(params.batteryStep)))),
      pv: round(Math.max(Number(params.minPv), ceilTo(pvTarget, Number(params.pvStep)))),
      raw: { energy: loads.dailyWh, backupEnergy: loads.backupWh, runningW: loads.runningW, surgeExtraW: loads.surgeExtraW, peak: loads.peakW, inverterTarget, batteryTarget, pvTarget },
      assumptions: { ...engine.DEFAULTS, ...a, psh: Number(peakSunHours), batteryShare }
    };
  }
  function sizingContext(context = {}) {
    const window = context.window || { start: 0, end: 24 };
    const profile = context.profile || engine.FLAT_PROFILE;
    for (const key of ['night', 'day', 'evening']) {
      if (!Number.isFinite(Number(profile[key])) || Number(profile[key]) < 0 || Number(profile[key]) > 1) {
        throw new RangeError('Load profile shares must be between 0 and 1.');
      }
    }
    if (Math.abs(profile.night + profile.day + profile.evening - 1) > 1e-6) {
      throw new RangeError('Load profile shares must sum to 1.');
    }
    return { window, profile: { night: Number(profile.night), day: Number(profile.day), evening: Number(profile.evening) } };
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
    const normalized = appliances.map((item, i) => {
      const inferred = Number(item.surgeMult || 1);
      return {
        name: item.name || `Appliance ${i + 1}`, qty: Number(item.qty), watts: Number(item.watts),
        useFactor: Number(item.useFactor ?? 1), dutyCycle: Number(item.dutyCycle ?? 1),
        isMotor: !!item.isMotor, surgeMult: item.isMotor ? inferred : 1,
        hoursPerDay: Number(item.hours), hoursInWindow: Number(item.backupHours ?? 0)
      };
    });
    const normalizedContext = sizingContext(context);
    const window = normalizedContext.window;
    const loads = engine.computeLoads({ appliances: normalized, window });
    return fromLoads(loads, peakSunHours, params, context.offGrid ? engine.batteryShareFromProfile(normalizedContext.profile) : 0);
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
    const normalizedContext = sizingContext(context);
    const window = context.window || normalizedContext.window;
    const profile = normalizedContext.profile;
    const loads = engine.computeLoadsAggregate({ dailyWh: dailyEnergyKwh * 1000, runningW: peakLoadKw * 1000, window, profile });
    return fromLoads(loads, peakSunHours, params, context.offGrid ? engine.batteryShareFromProfile(profile) : 0);
  }
  return { SIZING_VERSION, DEFAULT_SIZING_PARAMS, isSizingParamsValid, normalizeSizingDefaults, inferredSurgeMultiplier, calculateDesign, calculateAggregateLoadDesign, engineeringEngine: engine };
});
