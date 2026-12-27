'use strict';

const { calculateAggregateLoadDesign, DEFAULT_SIZING_PARAMS, FLAT_PROFILE } = require('../shared/sizing');

const REQUEST_FIELDS = new Set(['mode', 'dailyEnergyKwh', 'peakLoadKw', 'backupHours', 'backupLoadKw', 'batteryKwh', 'inverterKva', 'rechargeDays', 'peakSunHoursOverride', 'state']);

function finiteRange(value, minimum, maximum, label) {
  if (typeof value !== 'number' || !Number.isFinite(value) || value < minimum || value > maximum) {
    throw new Error(`${label} must be between ${minimum} and ${maximum}.`);
  }
  return value;
}

function backupWindow(hours) {
  if (hours === 24) return { start: 0, end: 24 };
  const start = 18;
  const end = start + hours;
  return end <= 24 ? { start, end } : { start, end: end - 24 };
}

function roundTwo(value) {
  return Math.round((Number(value) + Number.EPSILON) * 100) / 100;
}

function sizingRange(rawTarget, minimum, roundedEstimate) {
  return {
    minimum: roundTwo(Math.max(Number(minimum), Number(rawTarget))),
    roundedEstimate: roundTwo(Number(roundedEstimate))
  };
}

function publicSizingEstimate(body, sunHours) {
  if (!body || typeof body !== 'object' || Array.isArray(body)
    || Object.keys(body).some(key => !REQUEST_FIELDS.has(key))) {
    throw new Error('Provide supported sizing details only.');
  }
  if (body.mode !== undefined && !['loads', 'battery'].includes(body.mode)) {
    throw new Error('Choose a supported sizing method.');
  }

  if (body.mode === 'battery') {
    const batteryKwh = finiteRange(body.batteryKwh, 0.5, 1000, 'Battery size');
    const inverterKva = finiteRange(body.inverterKva, 0.3, 1000, 'Inverter size');
    const rechargeDays = finiteRange(body.rechargeDays, 1, 7, 'Recharge time');
    if (!Number.isInteger(rechargeDays)) throw new Error('Recharge time must be a whole number of sunny days from 1 to 7.');
    if (body.peakSunHoursOverride !== null && body.peakSunHoursOverride !== undefined) {
      finiteRange(body.peakSunHoursOverride, 1, 8, 'Local peak sun hours');
    }

    const stateCode = typeof body.state === 'string'
      ? body.state.normalize('NFKD').replace(/[^a-z0-9]/gi, '').toUpperCase()
      : '';
    const state = sunHours?.states?.[stateCode];
    if (!state || !Number.isFinite(Number(state.design)) || Number(state.design) <= 0) {
      throw new Error('Choose a Nigerian state or FCT from the list.');
    }
    const peakSunHours = body.peakSunHoursOverride ?? Number(state.design);
    const effectivePerformance = (DEFAULT_SIZING_PARAMS.pvPerformancePct / 100)
      * (DEFAULT_SIZING_PARAMS.inverterEfficiencyPct / 100);
    const requiredArrayKwp = batteryKwh / (rechargeDays * peakSunHours * effectivePerformance);
    const roundedArrayKwp = Math.max(
      DEFAULT_SIZING_PARAMS.minPv,
      Math.ceil((requiredArrayKwp - 1e-9) / DEFAULT_SIZING_PARAMS.pvStep) * DEFAULT_SIZING_PARAMS.pvStep
    );
    return {
      estimateOnly: true,
      mode: 'battery-recharge',
      stateCode,
      batteryKwh,
      inverterKva,
      rechargeDays,
      peakSunHours,
      peakSunHoursSource: body.peakSunHoursOverride == null
        ? (typeof state.source === 'string' ? state.source : 'Sunwise state solar-resource estimate')
        : 'User-entered local estimate',
      ranges: {
        inverterKva: sizingRange(inverterKva, inverterKva, inverterKva),
        batteryKwh: sizingRange(batteryKwh, batteryKwh, batteryKwh),
        arrayKwp: sizingRange(requiredArrayKwp, DEFAULT_SIZING_PARAMS.minPv, roundedArrayKwp)
      },
      disclaimer: `Planning estimate only. Solar array is estimated to recharge ${batteryKwh} kWh in ${rechargeDays} sunny day(s), using ${peakSunHours} peak sun-hours/day and ${DEFAULT_SIZING_PARAMS.pvPerformancePct}% PV performance with ${DEFAULT_SIZING_PARAMS.inverterEfficiencyPct}% inverter efficiency. The inverter rating is shown for reference; its manufacturer PV input limit and battery charge limit must be checked before installation. This estimate does not account for shading, weather variation, wiring, protection coordination, equipment compatibility, or local installation requirements. Have a qualified installer verify the design on site.`
    };
  }

  const dailyEnergyKwh = finiteRange(body.dailyEnergyKwh, 0.1, 1000, 'Daily energy');
  const peakLoadKw = finiteRange(body.peakLoadKw, 0.1, 1000, 'Peak load');
  const backupHoursValue = finiteRange(body.backupHours, 1, 24, 'Backup hours');
  if (!Number.isInteger(backupHoursValue)) throw new Error('Backup hours must be a whole number from 1 to 24.');
  if (dailyEnergyKwh > peakLoadKw * 24) throw new Error('Daily energy cannot exceed peak load running for 24 hours.');

  const backupLoadKw = body.backupLoadKw == null ? null : finiteRange(body.backupLoadKw, 0, peakLoadKw, 'Average backup load');
  const stateCode = typeof body.state === 'string'
    ? body.state.normalize('NFKD').replace(/[^a-z0-9]/gi, '').toUpperCase()
    : '';
  const state = sunHours?.states?.[stateCode];
  if (!state || !Number.isFinite(Number(state.design)) || Number(state.design) <= 0) {
    throw new Error('Choose a Nigerian state or FCT from the list.');
  }

  const design = calculateAggregateLoadDesign(
    { dailyEnergyKwh, peakLoadKw, backupHours: backupHoursValue, backupLoadKw },
    Number(state.design),
    DEFAULT_SIZING_PARAMS,
    { window: backupWindow(backupHoursValue), profile: FLAT_PROFILE, offGrid: true }
  );

  return {
    estimateOnly: true,
    stateCode,
    dailyEnergyKwh: design.energy,
    backupHours: backupHoursValue,
    backupEnergyKwh: design.raw.backupEnergy / 1000,
    backupProfile: backupLoadKw === null ? 'flat-daily-average' : 'essential-load-average',
    recovery: design.recovery,
    peakSunHours: Number(state.design),
    peakSunHoursSource: typeof state.source === 'string' ? state.source : 'Sunwise state solar-resource estimate',
    ranges: {
      inverterKva: sizingRange(design.raw.inverterTarget, DEFAULT_SIZING_PARAMS.minInverter, design.inverter),
      batteryKwh: sizingRange(design.raw.batteryTarget, DEFAULT_SIZING_PARAMS.minBattery, design.battery),
      arrayKwp: sizingRange(design.raw.pvTarget, DEFAULT_SIZING_PARAMS.minPv, design.pv)
    },
    disclaimer: 'Planning estimate only. The displayed range runs from the calculated requirement to Sunwise’s rounded sizing increment. It does not account for motor starting surge, site wiring, equipment compatibility, protection coordination, or local installation requirements. Have a qualified installer verify the design on site.'
  };
}

module.exports = { publicSizingEstimate, backupWindow };
