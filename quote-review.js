(function (root, factory) {
  const api = factory(typeof module === 'object' && module.exports ? require('./catalog-specs') : root.SunwiseCatalogSpecs);
  if (typeof module === 'object' && module.exports) module.exports = api;
  if (root) root.SunwiseQuoteReview = api;
})(typeof globalThis === 'object' ? globalThis : this, function (catalogSpecs) {
  'use strict';

  const electricalCategories = new Set(['Inverter', 'Battery', 'Solar panel', 'Cable', 'Breaker']);

  function panelStringPlan(quantity, minSeries, maxSeries, mpptCount) {
    for (let strings = 1; strings <= mpptCount; strings++) {
      if (quantity % strings !== 0) continue;
      const modulesPerString = quantity / strings;
      if (modulesPerString >= minSeries && modulesPerString <= maxSeries) return { strings, modulesPerString };
    }
    return null;
  }

  function recommendPanelQuantity(panel, inverter, targetKw) {
    if (!panel || !inverter || !Number.isFinite(Number(targetKw)) || Number(targetKw) <= 0) return null;
    const panelResult = catalogSpecs.normalize('Solar panel', panel.technicalSpecs || {});
    const inverterResult = catalogSpecs.normalize('Inverter', inverter.technicalSpecs || {});
    const watts = Number(panel.capacity);
    if (!panelResult.ready || !inverterResult.ready || !Number.isFinite(watts) || watts <= 0) return null;
    const pv = panelResult.specs, inv = inverterResult.specs;
    if (pv.vocV > inv.vdcMax || pv.iscA > inv.maxIscPerMpptA) return null;
    const minSeries = Math.ceil(inv.mpptMin / pv.vmpV);
    const maxSeries = Math.min(Math.floor(inv.mpptMax / pv.vmpV), Math.floor(inv.vdcMax / pv.vocV));
    if (minSeries > maxSeries) return null;
    const required = Math.max(minSeries, Math.ceil(Number(targetKw) * 1000 / watts));
    const maxModules = Math.floor(inv.maxPvInputW / watts);
    for (let quantity = required; quantity <= maxModules; quantity++) {
      const plan = panelStringPlan(quantity, minSeries, maxSeries, inv.nMppt);
      if (plan) return { quantity, requiredQuantity: Math.ceil(Number(targetKw) * 1000 / watts), ...plan, minSeries, maxSeries };
    }
    return null;
  }

  function reviewQuote(catalog = [], lines = [], design = {}) {
    const warnings = [];
    const products = lines.map(line => ({
      line,
      product: catalog.find(item => item.id === line.catalogId)
        || catalog.find(item => electricalCategories.has(item.category) && String(line.label || '').startsWith([item.brand, item.name].filter(Boolean).join(' ')))
    })).filter(row => row.product);
    const selected = category => products.find(row => row.product.category === category);
    const inverter = selected('Inverter');
    const panelRows = products.filter(row => row.product.category === 'Solar panel');
    const battery = selected('Battery');
    const electricalRows = products.filter(row => electricalCategories.has(row.product.category));
    const normalized = new Map();

    for (const { product } of electricalRows) {
      const result = catalogSpecs.normalize(product.category, product.technicalSpecs || {});
      normalized.set(product.id, result);
      if (!result.ready) warnings.push(`${product.category} · ${product.name}: add complete nameplate data before relying on an electrical compatibility check.`);
    }

    const inverterSpecs = inverter && normalized.get(inverter.product.id);
    const panelSpecs = panelRows.map(row => ({ ...row, specs: normalized.get(row.product.id) }));
    const arrayWatts = panelRows.reduce((sum, row) => sum + (Number(row.product.capacity) || 0) * (Number(row.line.qty) || 0), 0);

    if (inverter && inverterSpecs?.ready && panelRows.length && panelSpecs.every(row => row.specs?.ready)) {
      const { vdcMax, mpptMin, mpptMax, maxPvInputW, maxIscPerMpptA } = inverterSpecs.specs;
      if (arrayWatts > maxPvInputW) warnings.push(`Selected solar array (${arrayWatts} W) exceeds the inverter’s recorded maximum PV input (${maxPvInputW} W). Check the inverter manufacturer’s limits before issue.`);
      for (const { product, line, specs } of panelSpecs) {
        const { vocV, vmpV, iscA } = specs.specs;
        const quantity = Math.max(1, Number(line.qty) || 1);
        if (vocV > vdcMax) warnings.push(`${product.name}: one panel’s recorded Voc (${vocV} V) exceeds the inverter’s maximum PV voltage (${vdcMax} V). Do not use this pairing without manufacturer confirmation.`);
        const minSeries = Math.ceil(mpptMin / vmpV);
        const maxSeries = Math.min(Math.floor(mpptMax / vmpV), Math.floor(vdcMax / vocV));
        if (minSeries > maxSeries) warnings.push(`${product.name}: the recorded panel Vmp/Voc does not produce a series count inside this inverter’s MPPT and voltage limits.`);
        else if (quantity < minSeries) warnings.push(`${product.name}: the quote has ${quantity} panel(s), fewer than the ${minSeries} needed to reach the inverter’s recorded MPPT minimum at STC.`);
        else if (!panelStringPlan(quantity, minSeries, maxSeries, inverterSpecs.specs.nMppt)) warnings.push(`${product.name}: the quoted total of ${quantity} panels cannot be divided into whole strings inside the recorded STC MPPT window using one string per MPPT. Confirm the final string layout and current limits.`);
        else warnings.push(`${product.name}: a preliminary ${minSeries}–${maxSeries} panels per string fits the recorded STC voltage window. Cold-weather Voc correction, string allocation, and parallel-string current still need design review.`);
        if (iscA > maxIscPerMpptA) warnings.push(`${product.name}: panel Isc (${iscA} A) exceeds the inverter’s recorded maximum Isc per MPPT (${maxIscPerMpptA} A).`);
      }
    }

    if (inverter && battery) {
      const inv = inverterSpecs;
      const bat = normalized.get(battery.product.id);
      if (inv?.ready && bat?.ready && inv.specs.systemV !== bat.specs.moduleV) warnings.push(`Battery module voltage (${bat.specs.moduleV} V) differs from inverter DC bus voltage (${inv.specs.systemV} V). Confirm the manufacturer-approved battery series/parallel arrangement and BMS compatibility.`);
      if (inv?.ready && bat?.ready && Number(battery.line.qty) > 1) warnings.push('Battery quantity is estimated from kWh capacity. Confirm that the quoted quantity and its series/parallel arrangement are approved for the inverter and battery BMS.');
    }

    if (electricalRows.some(row => ['Cable', 'Breaker'].includes(row.product.category))) warnings.push('Cable and breaker selections use installer-configured size bands. This check does not calculate current, voltage drop, fault level, installation derating, or protection coordination. Verify them against the actual site and applicable standards.');
    if (!inverter) warnings.push(`No in-stock inverter was selected for the ${Number(design.inverter) || 'calculated'} kVA recommendation.`);
    if (!panelRows.length) warnings.push('No catalog solar panel is linked to this quote, so PV voltage and array compatibility could not be checked.');
    return { status: warnings.length ? 'review-required' : 'no-recorded-electrical-checks', warnings: [...new Set(warnings)] };
  }

  return { reviewQuote, recommendPanelQuantity };
});
