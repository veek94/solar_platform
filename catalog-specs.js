(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  if (root) root.SunwiseCatalogSpecs = api;
})(typeof globalThis === 'object' ? globalThis : this, function () {
  'use strict';

  const schemas = Object.freeze({
    'Solar panel': [
      ['wp', 'Rated power (Wp)', 'W'],
      ['voc', 'Open-circuit voltage (Voc)', 'V'],
      ['vmp', 'Maximum-power voltage (Vmp)', 'V'],
      ['isc', 'Short-circuit current (Isc)', 'A'],
      ['tcVoc', 'Voc temperature coefficient (example: -0.0025)', 'fraction/°C'],
      ['tcVmp', 'Vmp temperature coefficient (example: -0.0025)', 'fraction/°C']
    ],
    Inverter: [
      ['ratedVa', 'Rated apparent power', 'VA'],
      ['surgeVa', 'Surge apparent power', 'VA'],
      ['systemV', 'Battery DC system voltage', 'V'],
      ['vdcMax', 'Maximum PV open-circuit voltage', 'V'],
      ['mpptMin', 'MPPT minimum voltage', 'V'],
      ['mpptMax', 'MPPT maximum voltage', 'V'],
      ['nMppt', 'Number of MPPT inputs', ''],
      ['maxIscPerMppt', 'Maximum Isc per MPPT', 'A'],
      ['maxPvInputW', 'Maximum PV input power', 'W']
    ],
    Battery: [
      ['chemistry', 'Battery chemistry', ''],
      ['moduleV', 'Nominal module voltage', 'V'],
      ['moduleAh', 'Module capacity', 'Ah'],
      ['maxDischargeA', 'Maximum continuous discharge current', 'A']
    ],
    Controller: [
      ['controllerType', 'Controller type', ''],
      ['systemVoltages', 'Supported battery voltages', 'V'],
      ['ratedChargeA', 'Rated charge current', 'A'],
      ['maxPvVoc', 'Maximum PV open-circuit voltage', 'V'],
      ['pvInputWByVoltage', 'Maximum PV input power by battery voltage', 'W']
    ],
    Cable: [
      ['csa', 'Conductor cross-section', 'mm²'],
      ['ampacity', 'Allowable current (from approved design table)', 'A']
    ],
    Breaker: [
      ['ratedA', 'Rated current', 'A'],
      ['ratedVoltageV', 'Rated voltage', 'V'],
      ['interruptingKa', 'Interrupting rating', 'kA'],
      ['poles', 'Number of poles', '']
    ]
  });
  const chemistry = new Set(['lifepo4', 'agm', 'gel', 'tubular']);
  const aliases = Object.freeze({
    'Solar panel': { voc: 'vocV', vmp: 'vmpV', isc: 'iscA', tcVoc: 'tcVocPctPerC', tcVmp: 'tcVmpPctPerC' },
    Inverter: { maxIscPerMppt: 'maxIscPerMpptA' },
    Cable: { csa: 'csaMm2', ampacity: 'ampacityA' }
  });

  function fieldsFor(category) { return (schemas[category] || []).map(([key, label, unit]) => ({ key, label, unit })); }

  function normalize(category, input = {}) {
    const fields = fieldsFor(category), specs = {}, missing = [], invalid = [];
    const compat = aliases[category] || {};
    for (const { key } of fields) {
      const raw = input[key] ?? input[compat[key]];
      if (raw == null || String(raw).trim() === '') { missing.push(key); continue; }
      if (key === 'chemistry') {
        const value = String(raw).trim().toLowerCase();
        if (!chemistry.has(value)) invalid.push(key); else specs[key] = value;
        continue;
      }
      if (category === 'Controller' && key === 'controllerType') {
        const value = String(raw).trim().toLowerCase();
        if (!['mppt', 'pwm'].includes(value)) invalid.push(key); else specs[key] = value;
        continue;
      }
      if (category === 'Controller' && key === 'systemVoltages') {
        const values = String(raw).match(/\d+(?:\.\d+)?/g)?.map(Number) || [];
        if (!values.length || values.some(value => ![12, 24, 36, 48].includes(value))) invalid.push(key);
        else specs[key] = [...new Set(values)].join('/');
        continue;
      }
      if (category === 'Controller' && ['maxPvVoc', 'pvInputWByVoltage'].includes(key)) {
        specs[key] = String(raw).trim().slice(0, 120);
        continue;
      }
      const value = Number(raw);
      if (!Number.isFinite(value)) { invalid.push(key); continue; }
      if (key === 'tcVoc' || key === 'tcVmp') {
        if (value >= 0 || value < -0.1) { invalid.push(key); continue; }
      } else if (value <= 0) { invalid.push(key); continue; }
      if (key === 'nMppt' && !Number.isInteger(value)) { invalid.push(key); continue; }
      if (key === 'poles' && !Number.isInteger(value)) { invalid.push(key); continue; }
      specs[key] = value;
    }
    if (category === 'Solar panel' && specs.voc != null && specs.vmp != null && specs.vmp >= specs.voc) invalid.push('vmp');
    if (category === 'Inverter') {
      if (specs.surgeVa != null && specs.ratedVa != null && specs.surgeVa < specs.ratedVa) invalid.push('surgeVa');
      if (specs.mpptMax != null && specs.mpptMin != null && specs.mpptMax <= specs.mpptMin) invalid.push('mpptMax');
      if (specs.systemV != null && ![12, 24, 48].includes(specs.systemV)) invalid.push('systemV');
    }
    return { specs, missing, invalid: [...new Set(invalid)], ready: fields.length > 0 && missing.length === 0 && invalid.length === 0 };
  }

  return { categories: () => Object.keys(schemas), fieldsFor, normalize };
});
