(function (root, factory) {
  const api = factory(
    typeof module === 'object' && module.exports ? require('./catalog-specs') : root.SunwiseCatalogSpecs,
    typeof module === 'object' && module.exports ? require('./shared/sizing') : root.SunwiseEngineeringSizing
  );
  if (typeof module === 'object' && module.exports) module.exports = api;
  if (root) root.SunwiseQuoteReview = api;
})(typeof globalThis === 'object' ? globalThis : this, function (catalogSpecs, sizing) {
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
    const panelResult = catalogSpecs.normalize('Solar panel', { ...(panel.technicalSpecs || {}), wp: panel.technicalSpecs?.wp ?? panel.capacity });
    const inverterResult = catalogSpecs.normalize('Inverter', inverter.technicalSpecs || {});
    const watts = Number(panel.capacity ?? panelResult.specs.wp);
    if (!panelResult.ready || !inverterResult.ready || !Number.isFinite(watts) || watts <= 0) return null;
    const pv = panelResult.specs, inv = inverterResult.specs;
    if (pv.voc > inv.vdcMax || pv.isc > inv.maxIscPerMppt) return null;
    const minSeries = Math.ceil(inv.mpptMin / pv.vmp);
    const maxSeries = Math.min(Math.floor(inv.mpptMax / pv.vmp), Math.floor(inv.vdcMax / pv.voc));
    if (minSeries > maxSeries) return null;
    const required = Math.max(minSeries, Math.ceil(Number(targetKw) * 1000 / watts));
    const maxModules = Math.floor(inv.maxPvInputW / watts);
    for (let quantity = required; quantity <= maxModules; quantity++) {
      const plan = panelStringPlan(quantity, minSeries, maxSeries, inv.nMppt);
      if (plan) return { quantity, requiredQuantity: Math.ceil(Number(targetKw) * 1000 / watts), ...plan, minSeries, maxSeries };
    }
    return null;
  }

  function preferredItem(candidates, preferredIds) {
    const ids = Array.isArray(preferredIds) ? preferredIds : preferredIds ? [preferredIds] : [];
    return ids.map(id => candidates.find(candidate => candidate.product.id === id)).find(Boolean) || null;
  }

  function inventoryCables(catalog, role) {
    const rolePattern = role === 'ac' ? /\bac cable\b/ : role === 'battery' ? /\b(?:battery|dc|pv|solar) cable\b/ : /\b(?:pv|solar|dc) cable\b/;
    return catalog.filter(item => item?.category === 'Cable' && item.stock !== 'On order' && /^(?:1\s*)?(?:m|metres?|meters?)$/i.test(String(item.unit || '').trim()) && rolePattern.test(String(item.name || '').toLowerCase()))
      .map(item => ({ item, specs: catalogSpecs.normalize('Cable', item.technicalSpecs || {}).specs, ready: catalogSpecs.normalize('Cable', item.technicalSpecs || {}).ready }))
      .filter(candidate => candidate.ready);
  }

  function chooseCable(candidates, { currentA, lengthM, systemV, breakerA, assumptions }) {
    if (!candidates.length || !(Number(lengthM) > 0) || !(Number(systemV) > 0)) return null;
    const cableTable = candidates.map(candidate => ({ csa: candidate.specs.csa, ampacity: candidate.specs.ampacity }));
    const design = sizing.cableFor({ currentA, lengthOneWayM: lengthM, systemV, breakerA, cableTable }, assumptions);
    if (!design.chosen) return { design, item: null };
    const matches = candidates.filter(candidate => candidate.specs.csa === design.chosen.csa && candidate.specs.ampacity >= breakerA)
      .sort((left, right) => (Number(left.item.price) || 0) - (Number(right.item.price) || 0));
    return { design, item: matches[0]?.item || null };
  }

  function chooseBreaker(catalog, role, requiredA, requiredV) {
    const rolePattern = role === 'pv' ? /\b(?:pv|dc) breaker\b/ : role === 'battery' ? /\b(?:battery|dc) breaker\b/ : /\bac breaker\b/;
    return catalog.filter(item => item?.category === 'Breaker' && item.stock !== 'On order' && rolePattern.test(String(item.name || '').toLowerCase()))
      .map(item => ({ item, result: catalogSpecs.normalize('Breaker', item.technicalSpecs || {}) }))
      .filter(candidate => candidate.result.ready && candidate.result.specs.poles >= 2 && candidate.result.specs.ratedA >= requiredA && candidate.result.specs.ratedVoltageV >= requiredV)
      .sort((left, right) => left.result.specs.ratedA - right.result.specs.ratedA || (Number(left.item.price) || 0) - (Number(right.item.price) || 0))[0]?.item || null;
  }

  function chooseSpd(catalog, role, minimumVoltageV) {
    const rolePattern = role === 'ac' ? /\bac spd\b/ : /\b(?:dc|pv) spd\b/;
    return catalog.filter(item => item?.stock !== 'On order' && rolePattern.test(String(item.name || '').toLowerCase()))
      .map(item => ({ item, voltage: Number(item.technicalSpecs?.ratedVoltageV ?? item.technicalSpecs?.maxContinuousVoltageV) }))
      .filter(candidate => Number.isFinite(candidate.voltage) && candidate.voltage >= minimumVoltageV)
      .sort((left, right) => left.voltage - right.voltage || (Number(left.item.price) || 0) - (Number(right.item.price) || 0))[0] || null;
  }

  function planAutomaticAccessories({ catalog, design, selected, systemPlan, inverterCandidate, warnings }) {
    const lines = [], installation = design.installation || {};
    if (!(Number(installation.batteryCableRunM) > 0)) warnings.push('Measure the battery-to-inverter cable route so Sunwise can add a sized cable.');
    if (!(Number(installation.pvCableRunM) > 0)) warnings.push('Measure the solar-array-to-inverter cable route to add a sized PV cable.');
    if (!(Number(installation.acCableRunM) > 0)) warnings.push('Measure the inverter-to-distribution-board cable route to add a sized AC cable and breaker.');
    const assumptions = Object.fromEntries(['breakerFactor', 'dcVoltDropMax', 'copperResistivity']
      .filter(key => Number.isFinite(Number(design.assumptions?.[key])))
      .map(key => [key, Number(design.assumptions[key])]));
    const addCable = (role, routeLength, currentA, voltageV, breakerA, label) => {
      if (!(Number(routeLength) > 0)) return;
      const candidates = inventoryCables(catalog, role);
      const choice = chooseCable(candidates, { currentA, lengthM: Number(routeLength), systemV: voltageV, breakerA, assumptions });
      if (!choice?.item) {
        warnings.push(`No in-stock ${role.toUpperCase()} cable with a complete approved ampacity record meets the ${Number(routeLength)} m ${label} run. Add verified cable data or review this cable manually.`);
        return;
      }
      const quantity = Math.ceil(Number(routeLength) * 2 * 1.1);
      lines.push({ item: choice.item, quantity, sizingBasis: `${label} cable: ${Number(routeLength)} m one-way route, two conductors plus 10% allowance; ${currentA.toFixed(1)} A design current, ${voltageV.toFixed(0)} V, ${breakerA} A protection. Recorded ${choice.design.chosen.csa} mm² / ${choice.design.chosen.ampacity} A cable passes the stored ampacity and voltage-drop screen. Verify installation derating and termination limits.` });
    };

    if (inverterCandidate) {
      const batteryVoltageV = inverterCandidate.specs.systemV;
      const efficiency = Number(systemPlan?.reqBat?.eff) || Number(assumptions.inverterEfficiency) || Number(sizing.DEFAULTS?.inverterEfficiency) || 0.94;
      const powerFactor = Number(assumptions.pf) || Number(sizing.DEFAULTS?.pf) || 0.8;
      const batteryCurrentA = (inverterCandidate.specs.ratedVa * powerFactor) / (efficiency * batteryVoltageV);
      const batteryProtection = sizing.breakerFor(batteryCurrentA, assumptions);
      const batteryCableRunM = Number(installation.batteryCableRunM);
      if (batteryCableRunM > 0) {
        const choice = chooseCable(inventoryCables(catalog, 'battery'), {
          currentA: batteryCurrentA, lengthM: batteryCableRunM, systemV: batteryVoltageV,
          breakerA: batteryProtection.standardA, assumptions
        });
        if (choice?.item) {
          lines.push({ item: choice.item, quantity: Math.ceil(batteryCableRunM * 2 * 1.1), sizingBasis: `Battery-to-inverter cable: ${batteryCableRunM} m one-way route, two conductors plus 10% allowance; selected ${choice.design.chosen.csa} mm² / ${choice.design.chosen.ampacity} A using the stored ampacity and voltage-drop screen. Verify installation derating and termination limits.` });
        } else warnings.push('No in-stock battery/DC cable meets the preliminary ampacity and voltage-drop screen for this route.');
      }
      const batteryBreaker = chooseBreaker(catalog, 'battery', batteryProtection.standardA, batteryVoltageV);
      if (batteryBreaker) lines.push({ item: batteryBreaker, quantity: 1, sizingBasis: `Preliminary battery-side breaker screen: ${batteryProtection.standardA} A at a ${batteryVoltageV} V DC bus, based on the inverter nameplate and recorded efficiency assumption. Confirm interrupt rating, BMS limits, fault current, and manufacturer requirements.` });
      else warnings.push('No in-stock battery/DC breaker with recorded ratings meets the preliminary battery current and voltage.');
    }

    const panel = selected['Solar panel']?.item;
    const panelSpecs = panel && catalogSpecs.normalize('Solar panel', { ...(panel.technicalSpecs || {}), wp: panel.technicalSpecs?.wp ?? panel.capacity });
    const pv = systemPlan?.array && panelSpecs?.ready ? panelSpecs.specs : null;
    const protection = systemPlan?.pvProtection;
    if (pv && protection) {
      if (Number(installation.pvCableRunM) > 0) {
        const currentA = pv.isc * protection.parallelStrings;
        const voltageV = pv.vmp * systemPlan.array.series;
        const pvBreakerA = sizing.breakerFor(currentA, assumptions).standardA;
        addCable('pv', installation.pvCableRunM, currentA, voltageV, pvBreakerA, 'PV array-to-inverter');
      }
      const pvBreaker = chooseBreaker(catalog, 'pv', protection.standardA, protection.minimumVoltageV);
      if (pvBreaker) lines.push({ item: pvBreaker, quantity: 1, sizingBasis: `Preliminary PV DC breaker screen: ${protection.requiredA} A required, rounded to ${protection.standardA} A; cold-string voltage estimate ${Math.ceil(protection.minimumVoltageV)} V. Confirm string fusing and fault-current ratings.` });
      else warnings.push('No in-stock PV/DC breaker with recorded current and voltage ratings meets the estimated array requirements.');
      const pvSpd = chooseSpd(catalog, 'dc', protection.minimumVoltageV);
      if (pvSpd) lines.push({ item: pvSpd.item, quantity: 1, sizingBasis: `Preliminary PV surge-protection voltage screen: ${pvSpd.voltage} V item rating meets the estimated ${Math.ceil(protection.minimumVoltageV)} V cold-string voltage. Confirm SPD type, continuous operating voltage, discharge ratings, and placement.` });
      else if (catalog.some(item => item?.stock !== 'On order' && /\b(?:dc|pv) spd\b/i.test(String(item.name || '')))) warnings.push('No in-stock PV/DC SPD has a recorded voltage rating high enough for the estimated cold-string voltage.');
    }

    if (Number(installation.acCableRunM) > 0) {
      const voltageV = Number(installation.acOutputVoltageV), phaseCount = Number(installation.acPhaseCount);
      if (!inverterCandidate || !(voltageV > 0) || phaseCount !== 1) {
        warnings.push('To size the AC cable, enter the inverter nameplate voltage and use the supported single-phase configuration. Three-phase cable sizing is not available yet.');
      } else {
        const currentA = inverterCandidate.specs.ratedVa / voltageV;
        const breaker = sizing.breakerFor(currentA, assumptions);
        addCable('ac', installation.acCableRunM, currentA, voltageV, breaker.standardA, 'Inverter-to-distribution-board');
        const acBreaker = chooseBreaker(catalog, 'ac', breaker.standardA, voltageV);
        if (acBreaker) lines.push({ item: acBreaker, quantity: 1, sizingBasis: `Preliminary single-phase AC breaker screen: ${breaker.standardA} A at ${voltageV} V from the recorded inverter VA rating. Confirm conductor coordination, fault level, and protective-device requirements.` });
        else warnings.push('No in-stock AC breaker with recorded ratings meets the preliminary inverter output current and voltage.');
      }
    }

    const acSpdAvailable = catalog.some(item => item?.stock !== 'On order' && /\bac spd\b/i.test(String(item.name || '')));
    if (acSpdAvailable && Number(installation.acOutputVoltageV) > 0 && Number(installation.acPhaseCount) === 1) {
      const acSpd = chooseSpd(catalog, 'ac', Number(installation.acOutputVoltageV));
      if (acSpd) lines.push({ item: acSpd.item, quantity: 1, sizingBasis: `Preliminary AC surge-protection voltage screen: ${acSpd.voltage} V item rating meets the entered ${Number(installation.acOutputVoltageV)} V output. Confirm SPD type, continuous operating voltage, discharge ratings, and placement.` });
      else warnings.push('No in-stock AC SPD has a recorded voltage rating that meets the entered inverter output voltage.');
    } else if (acSpdAvailable) warnings.push('Enter the inverter AC output voltage and phase before Sunwise can screen the AC SPD in inventory.');
    if (catalog.some(item => item?.stock !== 'On order' && ['Mounting hardware', 'Balance of systems (BoS)', 'Trunking pipe', 'Protection box', 'Connector'].includes(item.category))) {
      warnings.push('Mounting, connector, earthing, and enclosure quantities still need site-specific rules. Sunwise has not guessed those quantities; review and add the required inventory lines.');
    }
    return lines;
  }

  function planCatalogEquipment(design = {}, catalog = [], preferredIds = {}) {
    const warnings = [];
    const selected = {};
    if (!sizing || !Array.isArray(catalog) || !Number.isFinite(Number(design.inverter)) || !Number.isFinite(Number(design.battery)) || !Number.isFinite(Number(design.pv))) {
      return { version: 'catalog-plan-1', selected, warnings: ['The catalog sizing plan could not run because design inputs are incomplete.'] };
    }

    const available = catalog.filter(item => item && item.stock !== 'On order');
    const candidates = category => available.filter(item => item.category === category).map(product => {
      const input = { ...(product.technicalSpecs || {}) };
      if (category === 'Solar panel' && input.wp == null && Number(product.capacity) > 0) input.wp = product.capacity;
      const result = catalogSpecs.normalize(category, input);
      return { product, specs: result.specs, ready: result.ready };
    });

    const inverterCandidates = candidates('Inverter').filter(candidate => candidate.ready).map(candidate => ({
      ...candidate,
      sizing: { ...candidate.specs, id: candidate.product.id, costKobo: Math.round((Number(candidate.product.cost) || 0) * 100) }
    }));
    const pf = Number(design.assumptions?.pf) > 0 ? Number(design.assumptions.pf) : 0.8;
    const requiredVA = Math.max(Number(design.inverter) * 1000, Number(design.raw?.inverterTarget) * 1000 || 0);
    const requiredSurgeVA = (Number(design.raw?.peak) || Number(design.peak) * 1000) / pf;
    const compatibleInverters = inverterCandidates.filter(candidate => candidate.specs.ratedVa >= requiredVA && candidate.specs.surgeVa >= requiredSurgeVA);
    const preferredInverter = preferredItem(compatibleInverters, preferredIds.Inverter);
    const lowestCostInverter = sizing.selectInverter(
      compatibleInverters.map(candidate => ({ ...candidate.sizing, product: candidate.product })),
      { requiredVA, requiredSurgeVA }
    ).item;
    const inverterCandidate = preferredInverter || compatibleInverters.find(candidate => candidate.product.id === lowestCostInverter?.id);

    if (!inverterCandidate) {
      warnings.push(inverterCandidates.length
        ? `No in-stock inverter datasheet meets the ${Math.ceil(requiredVA)} VA rated and ${Math.ceil(requiredSurgeVA)} VA surge requirements.`
        : 'No in-stock inverter has complete datasheet specifications for automatic matching.');
    } else {
      const inv = inverterCandidate.specs;
      selected.Inverter = {
        item: inverterCandidate.product,
        quantity: 1,
        sizingBasis: `Recorded nameplate: ${inv.ratedVa} VA rated / ${inv.surgeVa} VA surge; estimated requirement ${Math.ceil(requiredVA)} VA rated / ${Math.ceil(requiredSurgeVA)} VA surge. Verify against the selected appliances and manufacturer data.`
      };
    }

    let systemPlan = null;
    if (inverterCandidate) {
      const batteryCandidates = candidates('Battery').filter(candidate => candidate.ready
        && ['lifepo4', 'agm', 'gel', 'tubular'].includes(candidate.specs.chemistry)).map(candidate => ({
        ...candidate,
        sizing: { ...candidate.specs, id: candidate.product.id, costKobo: Math.round((Number(candidate.product.cost) || 0) * 100) }
      }));
      const preferredBattery = preferredItem(batteryCandidates, preferredIds.Battery);
      const chemistry = preferredBattery?.specs.chemistry
        || batteryCandidates.find(candidate => candidate.specs.chemistry === 'lifepo4')?.specs.chemistry
        || batteryCandidates[0]?.specs.chemistry;
      const chemistryBatteries = batteryCandidates.filter(candidate => candidate.specs.chemistry === chemistry);
      const panelCandidates = candidates('Solar panel').filter(candidate => candidate.ready).map(candidate => ({
        ...candidate,
        sizing: { ...candidate.specs, id: candidate.product.id }
      }));
      const preferredPanel = preferredItem(panelCandidates, preferredIds['Solar panel']);
      const raw = design.raw || {};
      const loads = { runningW: Number(raw.runningW), surgeExtraW: Number(raw.surgeExtraW), dailyWh: Number(raw.energy), backupWh: Number(raw.backupEnergy) };
      const assumptions = Object.fromEntries(['pf', 'headroom', 'inverterEfficiency', 'performanceRatio', 'roundTripEfficiency', 'dod', 'ageingMargin', 'tempColdC', 'tempCellHotC', 'breakerFactor', 'dcVoltDropMax', 'copperResistivity']
        .filter(key => Number.isFinite(Number(design.assumptions?.[key])))
        .map(key => [key, Number(design.assumptions[key])]));
      const batteryCableCandidates = inventoryCables(available, 'battery');
      const batteryCableRunM = Number(design.installation?.batteryCableRunM);
      const input = {
        loads,
        psh: Number(design.assumptions?.psh),
        batteryShare: Number(design.assumptions?.batteryShare),
        offGrid: true,
        chemistry,
        minimumInverterVA: requiredVA,
        minimumSurgeVA: requiredSurgeVA,
        minimumBatteryWh: Number(design.battery) * 1000,
        minimumPvWp: Number(design.pv) * 1000,
        ...(Number.isFinite(batteryCableRunM) && batteryCableRunM > 0 ? { cableLengthM: batteryCableRunM } : {})
      };
      const hasLoads = Object.values(loads).every(value => Number.isFinite(value) && value >= 0);
      let batteryPool = preferredBattery ? [preferredBattery] : chemistryBatteries;
      const makeSystemPlan = panels => hasLoads && chemistry && panels.length && Number.isFinite(input.psh) && input.psh > 0
        ? sizing.sizeSystem(input, {
          inverters: [{ ...inverterCandidate.specs, id: inverterCandidate.product.id, costKobo: Math.round((Number(inverterCandidate.product.cost) || 0) * 100) }],
          batteries: batteryPool.map(candidate => candidate.sizing),
          panels: panels.map(candidate => candidate.sizing),
          cableTable: batteryCableCandidates.map(candidate => ({ csa: candidate.specs.csa, ampacity: candidate.specs.ampacity }))
        }, assumptions)
        : null;
      systemPlan = preferredPanel ? makeSystemPlan([preferredPanel]) : null;
      let panelSource = systemPlan?.array && systemPlan.array.arrayWp >= Number(design.pv) * 1000
        ? panelCandidates.find(candidate => candidate.product.id === systemPlan.array.panel) : null;
      if (!panelSource) {
        systemPlan = makeSystemPlan(panelCandidates);
        panelSource = systemPlan?.array ? panelCandidates.find(candidate => candidate.product.id === systemPlan.array.panel) : null;
      }
      if (!systemPlan?.bank && preferredBattery) {
        batteryPool = chemistryBatteries;
        systemPlan = preferredPanel ? makeSystemPlan([preferredPanel]) : null;
        panelSource = systemPlan?.array && systemPlan.array.arrayWp >= Number(design.pv) * 1000
          ? panelCandidates.find(candidate => candidate.product.id === systemPlan.array.panel) : null;
        if (!panelSource) {
          systemPlan = makeSystemPlan(panelCandidates);
          panelSource = systemPlan?.array ? panelCandidates.find(candidate => candidate.product.id === systemPlan.array.panel) : null;
        }
      }

      if (systemPlan?.ok && systemPlan.bank) {
        const batteryCandidate = chemistryBatteries.find(candidate => candidate.product.id === systemPlan.bank.battery);
        if (batteryCandidate) {
          selected.Battery = {
            item: batteryCandidate.product,
            quantity: systemPlan.bank.modules,
            sizingBasis: `Shared catalog sizing engine: ${systemPlan.bank.series} series × ${systemPlan.bank.parallel} parallel module(s) for the ${Number(design.battery).toFixed(2)} kWh target, using recorded voltage, capacity and discharge limits. Confirm the inverter manufacturer’s approved battery/BMS pairing.`
          };
        }
      }
      if (!selected.Battery) {
        warnings.push(batteryCandidates.length
          ? 'No complete in-stock battery datasheet supports a series/parallel bank for the selected inverter DC bus.'
          : 'No in-stock battery has complete datasheet specifications for automatic matching.');
      }

      if (panelSource && systemPlan?.array?.arrayWp >= Number(design.pv) * 1000) {
        const specs = panelSource.specs, capacity = Number(panelSource.product.capacity);
        if (capacity > 0 && Math.abs(capacity - specs.wp) > 1) warnings.push(`${panelSource.product.name}: inventory capacity (${capacity} W) differs from the recorded datasheet rating (${specs.wp} W); confirm the catalog price unit.`);
        warnings.push(...(systemPlan.warnings || []));
        selected['Solar panel'] = {
          item: panelSource.product,
          quantity: systemPlan.array.panels,
          sizingBasis: `Shared catalog sizing engine: preliminary layout of ${systemPlan.array.parallel} parallel string(s) × ${systemPlan.array.series} panel(s) in series (${systemPlan.array.arrayWp} Wp) to meet the ${Number(design.pv).toFixed(2)} kWp estimate. Confirm cold-weather Voc, MPPT allocation and current limits.`
        };
      } else {
        warnings.push(panelCandidates.length
          ? 'No in-stock panel datasheet produces a temperature-adjusted array layout that meets the solar recommendation and inverter limits.'
          : 'No in-stock solar panel has complete datasheet specifications for automatic matching.');
      }
    }

    for (const category of ['Inverter', 'Battery', 'Solar panel']) {
      const ids = Array.isArray(preferredIds[category]) ? preferredIds[category] : preferredIds[category] ? [preferredIds[category]] : [];
      if (ids.length && selected[category] && !ids.includes(selected[category].item.id)) {
        warnings.push(`A saved ${category.toLowerCase()} default was not used because its recorded specifications did not produce a complete compatible match; Sunwise selected another documented in-stock model.`);
      }
    }

    const accessories = planAutomaticAccessories({ catalog: available, design, selected, systemPlan, inverterCandidate, warnings });
    return { version: 'catalog-plan-1', selected, accessories, pvProtection: systemPlan?.pvProtection ?? null, warnings: [...new Set(warnings)] };
  }

  function selectQuoteDefaults(defaults = [], catalog = [], design = {}, panelArrayKw = Number(design.pv) || 0, pvProtection = null) {
    const core = new Set(['Inverter', 'Battery', 'Solar panel']);
    const lines = [], warnings = [], groups = new Map();
    for (const row of defaults) {
      const item = catalog.find(entry => entry?.id === row.catalogId);
      if (!item || core.has(item.category) || item.stock === 'On order') continue;
      const name = String(item.name || '').toLowerCase();
      const isAc = item.category === 'Cable' ? /\bac cable\b/.test(name) : item.category === 'Breaker' ? /\bac breaker\b/.test(name) : false;
      const isDc = item.category === 'Cable' ? /\bdc cable\b/.test(name) : item.category === 'Breaker' ? /\bdc breaker\b/.test(name) : false;
      if ((item.category === 'Cable' || item.category === 'Breaker') && (isAc || isDc)) {
        const axis = isAc ? 'inverter' : 'solar';
        const limit = axis === 'inverter' ? Number(row.maxInverterKva) : Number(row.maxSolarKw);
        const requirement = axis === 'inverter' ? Number(design.inverter) : panelArrayKw;
        const key = `${item.category}:${isAc ? 'ac' : 'dc'}:${name.replace(/\s+\d.*$/, '').trim()}`;
        const candidate = { item, quantity: row.qty, axis, limit, requirement };
        if (!groups.has(key)) groups.set(key, []);
        groups.get(key).push(candidate);
        continue;
      }
      lines.push({ item, quantity: row.qty });
    }
    for (const candidates of groups.values()) {
      const sizeBandMatches = candidates.filter(candidate => candidate.limit >= candidate.requirement);
      if (!sizeBandMatches.length) {
        const { item, axis, requirement } = candidates[0];
        warnings.push(`No configured ${axis === 'inverter' ? 'inverter' : 'solar array'} size band for ${item.category.toLowerCase()} covers ${requirement}${axis === 'inverter' ? ' kVA' : ' kW'}.`);
        continue;
      }
      let compatible = sizeBandMatches;
      if (candidates[0].item.category === 'Breaker' && candidates[0].axis === 'solar') {
        if (!(Number(pvProtection?.standardA) > 0) || !(Number(pvProtection?.minimumVoltageV) > 0)) {
          warnings.push('A DC breaker was not selected because the chosen panel array has no complete current and cold-voltage basis. Review the panel and inverter specifications first.');
          continue;
        }
        compatible = sizeBandMatches.filter(candidate => {
          const result = catalogSpecs.normalize('Breaker', candidate.item.technicalSpecs || {});
          candidate.ratings = result.ready ? result.specs : null;
          return result.ready
            && result.specs.ratedA >= Number(pvProtection.standardA)
            && result.specs.ratedVoltageV >= Number(pvProtection.minimumVoltageV);
        }).sort((left, right) => left.ratings.ratedA - right.ratings.ratedA
          || left.ratings.ratedVoltageV - right.ratings.ratedVoltageV
          || left.limit - right.limit);
        if (!compatible.length) {
          warnings.push(`No configured DC breaker has complete nameplate ratings and a solar size band covering ${candidates[0].requirement} kW while meeting the preliminary ${pvProtection.standardA} A / ${Math.ceil(pvProtection.minimumVoltageV)} V minimum. Add a verified PV-rated breaker or review the selection manually.`);
          continue;
        }
      } else {
        compatible.sort((left, right) => left.limit - right.limit);
      }
      const { item, quantity, axis, limit } = compatible[0];
      const sizingBasis = axis === 'solar' && item.category === 'Breaker'
        ? `Preliminary PV array DC breaker screen: ${pvProtection.panelIscA} A panel Isc × ${pvProtection.parallelStrings} parallel string(s) = ${pvProtection.arrayIscA} A; ${pvProtection.breakerFactor}× gives ${pvProtection.requiredA} A, rounded up to ${pvProtection.standardA} A. Selected nameplate ${compatible[0].ratings.ratedA} A / ${compatible[0].ratings.ratedVoltageV} V; estimated cold-string Voc is ${Math.ceil(pvProtection.minimumVoltageV)} V. Confirm module maximum series-fuse rating, actual string-to-MPPT allocation, DC switching suitability, wiring, fault current, and local requirements with a qualified engineer.`
        : `Installer preset for ${axis === 'inverter' ? `${design.inverter} kVA inverter` : `${panelArrayKw.toFixed(2)} kW selected solar array`} (configured up to ${limit} ${axis === 'inverter' ? 'kVA' : 'kW'})`;
      lines.push({
        item,
        quantity,
        sizingBasis
      });
    }
    return { lines, warnings: [...new Set(warnings)] };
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
      const technicalSpecs = { ...(product.technicalSpecs || {}) };
      if (product.category === 'Solar panel' && technicalSpecs.wp == null && Number(product.capacity) > 0) technicalSpecs.wp = product.capacity;
      const result = catalogSpecs.normalize(product.category, technicalSpecs);
      normalized.set(product.id, result);
      if (!result.ready) warnings.push(`${product.category} · ${product.name}: add complete nameplate data before relying on an electrical compatibility check.`);
    }

    const inverterSpecs = inverter && normalized.get(inverter.product.id);
    const panelSpecs = panelRows.map(row => ({ ...row, specs: normalized.get(row.product.id) }));
    const arrayWatts = panelRows.reduce((sum, row) => sum + (Number(row.product.capacity) || 0) * (Number(row.line.qty) || 0), 0);

    if (inverter && inverterSpecs?.ready && panelRows.length && panelSpecs.every(row => row.specs?.ready)) {
      const { vdcMax, mpptMin, mpptMax, maxPvInputW, maxIscPerMppt } = inverterSpecs.specs;
      if (arrayWatts > maxPvInputW) warnings.push(`Selected solar array (${arrayWatts} W) exceeds the inverter’s recorded maximum PV input (${maxPvInputW} W). Check the inverter manufacturer’s limits before issue.`);
      for (const { product, line, specs } of panelSpecs) {
        const { voc, vmp, isc, wp } = specs.specs;
        const quantity = Math.max(1, Number(line.qty) || 1);
        if (Number(product.capacity) > 0 && Math.abs(Number(product.capacity) - wp) > 1) warnings.push(`${product.name}: the catalog capacity (${product.capacity} W) differs from the datasheet-rated power (${wp} W). Confirm the correct module before issue.`);
        if (voc > vdcMax) warnings.push(`${product.name}: one panel’s recorded Voc (${voc} V) exceeds the inverter’s maximum PV voltage (${vdcMax} V). Do not use this pairing without manufacturer confirmation.`);
        const minSeries = Math.ceil(mpptMin / vmp);
        const maxSeries = Math.min(Math.floor(mpptMax / vmp), Math.floor(vdcMax / voc));
        if (minSeries > maxSeries) warnings.push(`${product.name}: the recorded panel Vmp/Voc does not produce a series count inside this inverter’s MPPT and voltage limits.`);
        else if (quantity < minSeries) warnings.push(`${product.name}: the quote has ${quantity} panel(s), fewer than the ${minSeries} needed to reach the inverter’s recorded MPPT minimum at STC.`);
        else if (!panelStringPlan(quantity, minSeries, maxSeries, inverterSpecs.specs.nMppt)) warnings.push(`${product.name}: the quoted total of ${quantity} panels cannot be divided into whole strings inside the recorded STC MPPT window using one string per MPPT. Confirm the final string layout and current limits.`);
        else warnings.push(`${product.name}: a preliminary ${minSeries}–${maxSeries} panels per string fits the recorded STC voltage window. Cold-weather Voc correction, string allocation, and parallel-string current still need design review.`);
        if (isc > maxIscPerMppt) warnings.push(`${product.name}: panel Isc (${isc} A) exceeds the inverter’s recorded maximum Isc per MPPT (${maxIscPerMppt} A).`);
      }
    }

    if (inverter && battery) {
      const inv = inverterSpecs;
      const bat = normalized.get(battery.product.id);
      if (inv?.ready && bat?.ready && inv.specs.systemV !== bat.specs.moduleV) warnings.push(`Battery module voltage (${bat.specs.moduleV} V) differs from inverter DC bus voltage (${inv.specs.systemV} V). Confirm the manufacturer-approved battery series/parallel arrangement and BMS compatibility.`);
      if (inv?.ready && bat?.ready && Number(battery.line.qty) > 1) warnings.push('Battery quantity is estimated from kWh capacity. Confirm that the quoted quantity and its series/parallel arrangement are approved for the inverter and battery BMS.');
    }

    if (electricalRows.some(row => row.product.category === 'Cable')) warnings.push('Cable choices use the entered route length and recorded cable ampacity. Confirm installation method, temperature derating, voltage drop, fault level, and local requirements before issue.');
    if (electricalRows.some(row => row.product.category === 'Breaker')) warnings.push('Breaker selections are preliminary inventory matches. Verify the correct circuit role, manufacturer limits, protection coordination, fault level, installation conditions, and applicable standards with a qualified engineer.');
    if (!inverter) warnings.push(`No in-stock inverter was selected for the ${Number(design.inverter) || 'calculated'} kVA recommendation.`);
    if (!panelRows.length) warnings.push('No catalog solar panel is linked to this quote, so PV voltage and array compatibility could not be checked.');
    return { status: warnings.length ? 'review-required' : 'no-recorded-electrical-checks', warnings: [...new Set(warnings)] };
  }

  return { reviewQuote, recommendPanelQuantity, planCatalogEquipment, selectQuoteDefaults };
});
