(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  if (root) root.SunwiseSizing = api;
})(typeof globalThis === 'object' ? globalThis : this, function () {
  'use strict';

  const SIZING_VERSION = '1.0.0';
  const DEFAULT_SIZING_PARAMS = Object.freeze({
    inverterPowerFactorPct: 100,
    inverterMarginPct: 25,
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
      && params.batteryUsablePct > 0 && params.batteryUsablePct <= 100
      && params.pvPerformancePct > 0 && params.pvPerformancePct <= 100
      && params.minInverter >= 0 && params.minBattery >= 0 && params.minPv >= 0
      && params.inverterStep > 0 && params.batteryStep > 0 && params.pvStep > 0;
  }

  function calculateDesign(appliances, peakSunHours, params = DEFAULT_SIZING_PARAMS) {
    if (!Array.isArray(appliances) || appliances.length === 0) throw new TypeError('At least one appliance is required.');
    if (!Number.isFinite(Number(peakSunHours)) || Number(peakSunHours) <= 0) throw new RangeError('Peak sun hours must be greater than zero.');
    if (!isSizingParamsValid(params)) throw new RangeError('Sizing assumptions are invalid.');
    for (const appliance of appliances) {
      const values = ['qty', 'watts', 'hours'];
      if (!appliance || values.some(key => !Number.isFinite(Number(appliance[key])) || Number(appliance[key]) < 0)
        || !Number.isFinite(Number(appliance.backupHours ?? 0)) || Number(appliance.backupHours ?? 0) < 0) {
        throw new RangeError('Appliance quantity, wattage, and hours must be non-negative numbers.');
      }
    }

    const energyWh = appliances.reduce((sum, item) => sum + Number(item.qty) * Number(item.watts) * Number(item.hours), 0);
    const backupWh = appliances.reduce((sum, item) => sum + Number(item.qty) * Number(item.watts) * Number(item.backupHours ?? 0), 0);
    const peakW = appliances.reduce((sum, item) => sum + Number(item.qty) * Number(item.watts), 0);
    const energy = energyWh / 1000;
    const backupEnergy = backupWh / 1000;
    const peak = peakW / 1000;
    const ceilTo = (value, step) => Math.ceil((value - 1e-9) / step) * step;
    const round = value => +value.toFixed(2);
    const inverterTarget = peak / (Number(params.inverterPowerFactorPct) / 100) * (1 + Number(params.inverterMarginPct) / 100);
    const batteryTarget = backupEnergy / (Number(params.batteryUsablePct) / 100);
    const pvTarget = energy / (Number(peakSunHours) * (Number(params.pvPerformancePct) / 100));
    return {
      sizingVersion: SIZING_VERSION,
      energy: +energy.toFixed(1),
      backupEnergy: +backupEnergy.toFixed(1),
      peak: +peak.toFixed(1),
      inverter: round(Math.max(Number(params.minInverter), ceilTo(inverterTarget, Number(params.inverterStep)))),
      battery: round(Math.max(Number(params.minBattery), ceilTo(batteryTarget, Number(params.batteryStep)))),
      pv: round(Math.max(Number(params.minPv), ceilTo(pvTarget, Number(params.pvStep)))),
      raw: { energy: energyWh, backupEnergy: backupWh, peak: peakW, inverterTarget, batteryTarget, pvTarget }
    };
  }

  function calculateAggregateLoadDesign(load, peakSunHours, params = DEFAULT_SIZING_PARAMS) {
    const dailyEnergyKwh = Number(load?.dailyEnergyKwh);
    const peakLoadKw = Number(load?.peakLoadKw);
    const backupHours = Number(load?.backupHours);
    if (![dailyEnergyKwh, peakLoadKw, backupHours].every(Number.isFinite)
      || dailyEnergyKwh <= 0 || peakLoadKw <= 0 || backupHours < 1 || backupHours > 24
      || dailyEnergyKwh > peakLoadKw * 24) {
      throw new RangeError('Enter valid daily energy, peak load, and backup duration values.');
    }
    const equivalentHours = dailyEnergyKwh / peakLoadKw;
    const appliance = {
      name: 'Customer-supplied total load',
      qty: 1,
      watts: peakLoadKw * 1000,
      hours: equivalentHours,
      backupHours: equivalentHours * backupHours / 24
    };
    return calculateDesign([appliance], peakSunHours, params);
  }

  return { SIZING_VERSION, DEFAULT_SIZING_PARAMS, isSizingParamsValid, calculateDesign, calculateAggregateLoadDesign };
});
