(function (root, factory) {
  const api = factory(typeof module === 'object' && module.exports ? require('../catalog-specs') : root.SunwiseCatalogSpecs);
  if (typeof module === 'object' && module.exports) module.exports = api;
  if (root) root.SunwiseCatalogValidation = api;
})(typeof globalThis === 'object' ? globalThis : this, function (catalogSpecs) {
  'use strict';

  function sizingCategory(category = '') {
    const value = String(category).trim().toLowerCase().replace(/[^a-z]/g, '');
    if (value.includes('spd') || value.includes('surgeprotec')) return 'SPD';
    if (value.includes('panel') || value.includes('photovoltaic')) return 'Solar panel';
    if (value.includes('inverter')) return 'Inverter';
    if (value.includes('battery')) return 'Battery';
    if (value.includes('controller') || value.includes('mppt') || value.includes('pwm')) return 'Controller';
    if (value.includes('cable')) return 'Cable';
    if (value.includes('breaker')) return 'Breaker';
    return '';
  }

  function validateCatalogItem(item = {}) {
    if (!item || typeof item !== 'object' || Array.isArray(item)) {
      return { valid: false, category: 'inventory item', missing: [], invalid: ['item'] };
    }
    const category = sizingCategory(item.category);
    if (!category) return { valid: true, category: '', missing: [], invalid: [], specs: {} };
    const supplied = { ...(item.technicalSpecs || {}) };
    if (category === 'Solar panel' && supplied.wp == null && Number(item.capacity) > 0) supplied.wp = item.capacity;
    const result = catalogSpecs.normalize(category, supplied);
    const validPartialCable = category === 'Cable' && Number(result.specs.csa) > 0 && result.invalid.length === 0;
    return { ...result, category, valid: result.ready || validPartialCable };
  }

  // A legacy panel can be corrected without qualifying it for automatic matching.
  function canEditIncompletePanel(old, item) {
    if (!old?.id || old.id !== item.id || sizingCategory(old.category) !== 'Solar panel' ||
        sizingCategory(item.category) !== 'Solar panel') return false;
    const before = validateCatalogItem(old), after = validateCatalogItem(item);
    return !before.valid && !before.invalid.length && !after.invalid.length &&
      Number(item.capacity) > 0 && Number(item.capacity) === after.specs.wp &&
      after.missing.every(key => before.missing.includes(key));
  }

  return { sizingCategory, validateCatalogItem, canEditIncompletePanel };
});
