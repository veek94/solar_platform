(function (root, factory) {
  const api = factory(root);
  if (typeof module === 'object' && module.exports) module.exports = api;
  if (root) {
    // Compatibility bridge for older UI call sites. Calculation logic lives in
    // shared/sizing.js and is the same implementation used by the server.
    root.SunwiseSizing = api;
    root.DEFAULT_SIZING_PARAMS = api.DEFAULT_SIZING_PARAMS;
    root.calculateDesign = api.calculateDesign;
    root.calculateAggregateLoadDesign = api.calculateAggregateLoadDesign;
    root.isSizingParamsValid = api.isSizingParamsValid;
  }
})(typeof globalThis === 'object' ? globalThis : this, function (root) {
  'use strict';
  const engine = root.SunwiseEngineeringSizing || (typeof require === 'function' ? require('./shared/sizing.js') : null);
  if (!engine?.calculateDesign || !engine?.calculateAggregateLoadDesign) {
    throw new Error('The shared Sunwise sizing engine must load before the sizing compatibility bridge.');
  }
  return Object.assign({}, engine, {
    SIZING_VERSION: engine.DESIGN_SIZING_VERSION,
    engineeringEngine: engine
  });
});
