'use strict';

const { calculateAggregateLoadDesign, DEFAULT_SIZING_PARAMS, FLAT_PROFILE } = require('../shared/sizing');

const REQUEST_FIELDS = new Set(['dailyEnergyKwh', 'peakLoadKw', 'backupHours', 'state']);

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
    throw new Error('Provide daily energy, peak load, backup hours, and state only.');
  }

  const dailyEnergyKwh = finiteRange(body.dailyEnergyKwh, 0.1, 1000, 'Daily energy');
  const peakLoadKw = finiteRange(body.peakLoadKw, 0.1, 1000, 'Peak load');
  const backupHoursValue = finiteRange(body.backupHours, 1, 24, 'Backup hours');
  if (!Number.isInteger(backupHoursValue)) throw new Error('Backup hours must be a whole number from 1 to 24.');
  if (dailyEnergyKwh > peakLoadKw * 24) throw new Error('Daily energy cannot exceed peak load running for 24 hours.');

  const stateCode = typeof body.state === 'string'
    ? body.state.normalize('NFKD').replace(/[^a-z0-9]/gi, '').toUpperCase()
    : '';
  const state = sunHours?.states?.[stateCode];
  if (!state || !Number.isFinite(Number(state.design)) || Number(state.design) <= 0) {
    throw new Error('Choose a Nigerian state or FCT from the list.');
  }

  const design = calculateAggregateLoadDesign(
    { dailyEnergyKwh, peakLoadKw, backupHours: backupHoursValue },
    Number(state.design),
    DEFAULT_SIZING_PARAMS,
    { window: backupWindow(backupHoursValue), profile: FLAT_PROFILE, offGrid: true }
  );

  return {
    estimateOnly: true,
    stateCode,
    dailyEnergyKwh: design.energy,
    backupHours: backupHoursValue,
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
