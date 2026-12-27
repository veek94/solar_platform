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
    const rolePattern = (role === 'ac' || role === 'input') ? /\bac cable\b/ : role === 'battery' ? /\b(?:battery|dc) cable\b/ : /\b(?:pv|solar|dc) cable\b/;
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

  const protectionFields = {
    input: ['maxLoad','fault','limit','poles','mode','points','uc','up','discharge','impulse','layout'],
    ac: ['maxLoad','fault','limit','poles','mode','points','uc','up','discharge','impulse','layout'],
    battery: ['maxLoad','fault','limit','poles','maxV'],
    pv: ['maxLoad','fault','limit','poles','mode','points','uc','up','discharge','impulse','layout']
  };
  function cleanProtection(input) {
    const result = {};
    for (const [role, fields] of Object.entries(protectionFields)) {
      result[role] = {};
      for (const field of fields) {
        const raw = input?.[role]?.[field];
        if (!['number','string'].includes(typeof raw)) continue;
        const value = Number(raw);
        if (!Number.isFinite(value) || value <= 0 || value > 100000) continue;
        if (field === 'points' && (!Number.isInteger(value) || value > 100)) continue;
        if (field === 'poles' && ![1,2,3,4].includes(value)) continue;
        if (field === 'mode' && ![2,12].includes(value)) continue;
        if (field === 'layout' && ![1,2,3,4,5,6].includes(value)) continue;
        result[role][field] = value;
      }
    }
    return result;
  }

  function planAutomaticAccessories({ catalog, design, selected, systemPlan, inverterCandidate, warnings }) {
    const lines = [], site = design.installation || {}, data = cleanProtection(site.protection);
    const stock = catalog.filter(item => ['In stock','Low stock'].includes(item.stock));
    const price = item => Number(item.price)>0 ? Number(item.price) : Infinity;
    function add(item, quantity, sizingBasis, role) {
      if (!(Number(item.price)>0)) warnings.push(`${item.name} needs a selling price. The total excludes its cost.`);
      if (item.stock === 'Low stock') warnings.push(`Check the available quantity for ${item.name}.`);
      lines.push({item, quantity, sizingBasis, role});
    }
    function devices(category, circuit) {
      return stock.filter(item => item.category === category)
        .map(item => ({item, ...catalogSpecs.normalize(category,item.technicalSpecs || {})}))
        .filter(row => row.ready && row.specs.circuit === circuit);
    }
    function circuit(role, label, code, current, voltage, route, phases = 1) {
      const req = data[role];
      const load = Math.max(current,req.maxLoad || 0);
      const target = sizing.breakerFor(load);
      const minimum = target.standardA;
      const poles = req.poles;
      const validPoles = code === 1 ? (phases === 3 ? [3,4] : [1,2]).includes(poles) : [1,2,3,4].includes(poles);
      const missing = [];
      if (!req.maxLoad) missing.push('maximum circuit current');
      if (!req.fault) missing.push('fault current');
      if (!req.limit) missing.push('maximum permitted breaker rating');
      if (!validPoles) missing.push('pole configuration');
      if (!(voltage>0)) missing.push('maximum voltage');
      const breaker = !missing.length && minimum && devices('Breaker',code)
        .filter(({specs:s}) => s.poles === poles && s.ratedA >= minimum && s.ratedA <= req.limit &&
          s.ratedVoltageV >= voltage && s.interruptingKa >= req.fault)
        .sort((a,b)=>a.specs.ratedA-b.specs.ratedA || price(a.item)-price(b.item))[0];
      if (!breaker) warnings.push(missing.length ? `${label} breaker: enter ${missing.join(', ')}.` :
        minimum ? `${label}: no stocked breaker meets ${minimum}–${req.limit} A, ${poles} poles, ${Math.ceil(voltage)} V and ${req.fault} kA. Check the limits and stock.` :
        `${label}: current exceeds the supported breaker range.`);
      else {
        const s = breaker.specs;
        add(breaker.item,1,`${label} breaker · ${load.toFixed(2)} A design current, ${target.requiredA.toFixed(2)} A after allowance. Selected ${s.ratedA} A, ${s.poles} poles, ${s.ratedVoltageV} V, ${s.interruptingKa} kA. Check trip curve, polarity, disconnection time and manufacturer coordination.`,role);
      }
      if (!route || !minimum || !req.maxLoad || phases===3) {
        warnings.push(`${label}: ${phases===3?'review three-phase cable sizing separately':'confirm the route and current for cable sizing'}. Verify cable protection before issue.`);
      } else {
        const breakerA = breaker?.specs.ratedA || minimum;
        const operatingV = role==='pv' ? catalogSpecs.normalize('Solar panel', selected['Solar panel'].item.technicalSpecs).specs.vmp * systemPlan.array.series :
          role==='battery' ? inverterCandidate.specs.systemV : voltage;
        const choice = chooseCable(inventoryCables(stock,role),{currentA:load,lengthM:route,systemV:operatingV,breakerA,assumptions:design.assumptions || {}});
        if (choice?.item) add(choice.item,Math.ceil(route*22/10),`${label} · ${route} m each way plus 10%, screened for ${breakerA} A protection. Confirm conductor type and site derating.`,role);
        else warnings.push(`${label}: no cable passes the ${breakerA} A and voltage drop checks. Review before issue.`);
      }
      if (role==='battery') return;
      const layoutOK = (role==='pv' ? [5,6] : phases===3 ? [3,4] : [1,2]).includes(req.layout);
      if (!req.mode || !req.points || !req.uc || !req.up || !req.discharge || !req.fault || !layoutOK || (req.mode===12 && !req.impulse)) {
        warnings.push(`${label}: complete the surge protection details and fault current to select an SPD.`);
        return;
      }
      const uc = Math.max(req.uc,role==='pv' ? voltage : phases===3 ? voltage/Math.sqrt(3) : voltage);
      const spd = devices('SPD',code).filter(({specs:s})=>s.layout===req.layout && s.mode===req.mode &&
        s.uc>=uc && s.up<=req.up && s.discharge>=req.discharge && s.fault>=req.fault &&
        (req.mode!==12 || s.impulse>=req.impulse))
        .sort((a,b)=>a.specs.up-b.specs.up || price(a.item)-price(b.item))[0];
      if (!spd) warnings.push(`${label}: no stocked SPD matches the connection, type, voltage, surge and fault ratings.`);
      else {
        const s=spd.specs;
        add(spd.item,req.points,`${label} SPD · ${req.points} protection point(s), Type ${s.mode===12?'1+2':'2'}, Uc ${s.uc} V, Up ${s.up} kV, In ${s.discharge} kA${s.mode===12?', Iimp '+s.impulse+' kA':''}, fault rating ${s.fault} kA. Verify upstream backup protection and coordination at each location.`,role);
      }
    }
    // Input may include bypass and charging. Never substitute inverter output current.
    const inputV = Number(site.acInputVoltageV), inputPhases = Number(site.acInputPhaseCount);
    if (data.input.maxLoad && [1,3].includes(inputPhases) && inputV>=50 && inputV<=1000) {
      circuit('input','AC input',1,data.input.maxLoad,inputV,site.acInputCableRunM,inputPhases);
    } else if (site.acInputCableRunM) warnings.push('Confirm AC input voltage, phases and maximum input current including bypass and charging.');
    if (!inverterCandidate) {
      warnings.push('Confirm inverter specifications before selecting protection.');
      return lines;
    }
    const inv=inverterCandidate.specs, phases=Number(site.acPhaseCount), volts=Number(site.acOutputVoltageV);
    if ([1,3].includes(phases) && volts>=50 && volts<=1000) {
      circuit('ac','AC output',1,inv.ratedVa/(volts*(phases===3?Math.sqrt(3):1)),volts,site.acCableRunM,phases);
    } else warnings.push('Enter inverter output voltage and phase for AC protection.');
    const batteryV=data.battery.maxV;
    if (selected.Battery && batteryV>=inv.systemV) {
      const efficiency=systemPlan.reqBat.eff;
      circuit('battery','Battery DC',2,inv.ratedVa*(design.assumptions?.pf || sizing.DEFAULTS.pf)/(efficiency*inv.systemV),batteryV,site.batteryCableRunM);
    } else warnings.push('Confirm the battery bank and its maximum DC voltage for battery protection.');
    const pv=systemPlan?.pvProtection;
    if (selected['Solar panel'] && pv?.minimumVoltageV>0 && pv.arrayIscA>0) {
      circuit('pv','Combined solar DC',3,pv.arrayIscA,pv.minimumVoltageV,site.pvCableRunM);
      warnings.push('Solar protection is for one combined array circuit. Review individual string fuses and separate MPPT circuits.');
    } else warnings.push('Confirm the solar array layout for PV protection.');
    return lines;
  }

  // Budget suggestions only. Site fault level, cable protection, earthing and
  // SPD coordination cannot be derived from the inverter's power rating.
  function suggestProtection({ catalog, design, selected, systemPlan, existing }) {
    const result = [], site = design.installation || {};
    const phases = Number(site.acPhaseCount);
    const inverter = selected.Inverter?.item;
    if (!inverter) return result;
    const inv = catalogSpecs.normalize('Inverter', inverter.technicalSpecs || {}).specs;
    const ratedVA = Number(inv.ratedVa) || Number(design.inverter) * 1000;
    const busV = Number(inv.systemV) || Number(String(inverter.name || '').match(/\b(12|24|48)\s*V\b/i)?.[1]);
    const acV = Number(site.acOutputVoltageV) || (phases === 3 ? 400 : 230);
    const roles = [];
    if ([1, 3].includes(phases) && ratedVA > 0) roles.push({
      role: 'ac', circuit: 1, amps: ratedVA / (acV * (phases === 3 ? Math.sqrt(3) : 1)), volts: acV
    });
    if (busV > 0 && ratedVA > 0) roles.push({
      role: 'battery', circuit: 2, amps: ratedVA / (busV * (design.assumptions?.inverterEfficiency || 0.9)), volts: busV
    });
    const pv = systemPlan?.pvProtection;
    if (pv?.arrayIscA > 0 && pv.minimumVoltageV > 0) roles.push({
      role: 'pv', circuit: 3, amps: pv.arrayIscA, volts: pv.minimumVoltageV
    });
    const stock = catalog.filter(item => ['In stock', 'Low stock'].includes(item.stock) && item.supplierImportOnly !== true);
    const side = { ac: /\bac\b|single.phase|three.phase|\b[13]\s*phase/i,
      battery: /\bbattery\b|\bbatt\b|\bdc\b/i, pv: /\bsolar\b|\bpv\b|\bdc\b/i };
    for (const { role, circuit, amps, volts } of roles) {
      for (const category of (role === 'battery' ? ['Breaker'] : ['Breaker', 'SPD'])) {
        if (existing.some(line => line.role === role && line.item.category === category)) continue;
        const minimum = sizing.breakerFor(amps).standardA;
        const candidates = stock.filter(item => item.category === category).map(item => {
          const specs = catalogSpecs.normalize(category, item.technicalSpecs || {}).specs;
          const name = String(item.name || '');
          const nameCircuit = /\b(?:solar|pv)\b/i.test(name) ? 3 : /\bbatt(?:ery)?\b/i.test(name) ? 2 : /\bac\b/i.test(name) ? 1 : 0;
          if (specs.circuit ? specs.circuit !== circuit : !(nameCircuit === circuit || (!nameCircuit && side[role].test(name)))) return null;
          if (category === 'Breaker') {
            const rating = Number(specs.ratedA) || Number(name.match(/\b(\d+(?:\.\d+)?)\s*A\b/i)?.[1]);
            if (!minimum || !rating || rating < minimum || (specs.ratedVoltageV && specs.ratedVoltageV < volts)) return null;
            return { item, rating };
          }
          if (specs.layout && role === 'ac' && !(phases === 3 ? [3, 4] : [1, 2]).includes(specs.layout)) return null;
          if (specs.uc && specs.uc < volts / (role === 'ac' && phases === 3 ? Math.sqrt(3) : 1)) return null;
          return { item, rating: Number(specs.uc) || Infinity };
        }).filter(Boolean).sort((a,b) => a.rating - b.rating || (Number(a.item.price) || Infinity) - (Number(b.item.price) || Infinity));
        if (!candidates.length) continue;
        const basis = category === 'Breaker'
          ? `Budget candidate: estimated ${amps.toFixed(1)} A, preliminary size ${minimum} A. Verify actual circuit current, cable rating, DC/AC suitability, poles and fault rating before issue.`
          : 'Budget candidate only. Confirm earthing, SPD type, voltage, surge rating and backup protection with the installer before issue.';
        result.push({ item: candidates[0].item, quantity: 1, role, sizingBasis: basis, provisional: true });
      }
    }
    return result;
  }

  // Used for pricing only, after the electrical planner has finished.
  function nameEstimate(category, name) {
    const label = String(name || '').toLowerCase().replace(/kilowatt[\s-]*hours?/g,'kwh').replace(/kilowatts?/g,'kw').replace(/watts?/g,'w');
    if (/surge|peak power|[0-9]\s*[-–/]\s*\d/.test(label)) return null;
    const ratings = [...label.matchAll(/(?:^|[^\d.,])(\d+(?:[.,]\d+)?)\s*(kwp|kwh|kva|kw|wp|va|wh|w)(?![a-z])/g)]
      .filter(([, , unit]) => (category === 'Battery' ? ['kwh','wh'] : category === 'Inverter' ? ['kva','va','kw','w'] : ['wp','kwp','w','kw']).includes(unit));
    if (ratings.length !== 1 || /,\d{3}$/.test(ratings[0][1])) return null;
    const [, raw, unit] = ratings[0];
    const amount = Number(raw.replace(',','.')) * (unit.startsWith('k') ? 1000 : 1);
    return amount > 0 && Number.isFinite(amount) ? {amount, unit} : null;
  }

  function priceCandidates(candidates, selected, preferredIds, design, requiredVA, requiredSurgeVA, warnings) {
    const estimates = {};
    const bus = item => {
      const recorded = Number(item?.technicalSpecs?.systemV || item?.technicalSpecs?.moduleV);
      const volts = String(item?.name || '').match(/\b(12|12\.8|24|25\.6|48|51\.2|96)\s*v(?:dc)?\b/i);
      return recorded || Number(volts?.[1]) || 0;
    };
    for (const category of ['Inverter','Battery','Solar panel']) {
      if (selected[category]) continue;
      const inverter = (selected.Inverter || estimates.Inverter)?.item;
      const target = category === 'Inverter' ? requiredVA : Number(category === 'Battery' ? design.battery : design.pv) * 1000;
      if (!(target > 0)) continue;
      const options = [];
      for (const {product:item, ready, specs} of candidates(category)) {
        if (ready && (category === 'Inverter' || selected.Inverter)) continue;
        if (catalogSpecs.normalize(category,item.technicalSpecs || {}).invalid.length) continue;
        const rating = category === 'Solar panel' && specs.wp > 0
          ? {amount:specs.wp, unit:'wp'} : nameEstimate(category,item.name);
        if (!rating) continue;
        const {amount,unit} = rating;
        const unitLabel = String(item.unit || '').toLowerCase().trim();
        if (Number(item.capacity) > 0 && unitLabel === unit &&
            Math.abs(Number(item.capacity) * (unit.startsWith('k') ? 1000 : 1) - amount) > 0.001) continue;
        if (category === 'Inverter' && (amount < target || specs.ratedVa < target || specs.surgeVa < requiredSurgeVA ||
            (unit.endsWith('va') && specs.ratedVa && specs.ratedVa !== amount))) continue;
        if (category === 'Battery' && bus(item) && bus(inverter) && bus(item) !== bus(inverter)) continue;
        if (category === 'Solar panel' && (item.technicalSpecs?.voc > inverter?.technicalSpecs?.vdcMax ||
            item.technicalSpecs?.isc > inverter?.technicalSpecs?.maxIscPerMppt)) continue;
        const quantity = Math.max(1, Math.ceil(target / amount - 1e-10));
        if (quantity > 1000 || (category === 'Solar panel' && amount * quantity > inverter?.technicalSpecs?.maxPvInputW && inverter.technicalSpecs.maxPvInputW > 0)) continue;
        const sizingBasis = 'Price estimate from inventory rating only. Confirm ratings and compatibility before installation.';
        options.push({item, quantity, amount, sizingBasis});
      }
      const ids = [preferredIds[category]].flat();
      options.sort((a,b) => Number(ids.includes(b.item.id))-Number(ids.includes(a.item.id)) ||
        a.amount*a.quantity-b.amount*b.quantity || a.quantity-b.quantity);
      if (options.length) {
        const best = options[0];
        estimates[category] = best;
        if (category === 'Solar panel' && best.quantity > 1) {
          const lower = (best.quantity - 1) * best.amount;
          const upper = best.quantity * best.amount;
          if (target - lower < upper - target) {
            best.alternative = {lower, upper, shortfall:Math.round(target - lower), excess:Math.round(upper - target)};
            warnings.push('Panel quantity: ' + (best.quantity - 1) + ' × ' + best.amount + ' W gives ' + lower / 1000 +
              ' kWp (' + best.alternative.shortfall + ' W short). ' + best.quantity + ' gives ' + upper / 1000 +
              ' kWp (' + best.alternative.excess + ' W above target). Review the quote quantity.');
          }
        }
      }
    }
    return estimates;
  }

  function planCatalogEquipment(design = {}, catalog = [], preferredIds = {}) {
    const warnings = [];
    const selected = {};
    if (!sizing || !Array.isArray(catalog) || !Number.isFinite(Number(design.inverter)) || !Number.isFinite(Number(design.battery)) || !Number.isFinite(Number(design.pv))) {
      return { version: 'catalog-plan-1', selected, warnings: ['The catalog sizing plan could not run because design inputs are incomplete.'] };
    }

    const available = catalog.filter(item => item && item.supplierImportOnly !== true && ['In stock','Low stock'].includes(item.stock))
      .map(item => /^(?:lithium|lead[ –-]acid) battery$/i.test(item.category) ? {...item,category:'Battery'} : item);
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
        const mpptSummary = (systemPlan.array.mpptAllocation || [])
          .map(input => `MPPT ${input.mppt}: ${input.parallelStrings} parallel string(s), ${input.arrayIscA.toFixed(2)} A`)
          .join('; ');
        if (capacity > 0 && Math.abs(capacity - specs.wp) > 1) warnings.push(`${panelSource.product.name}: inventory capacity (${capacity} W) differs from the recorded datasheet rating (${specs.wp} W); confirm the catalog price unit.`);
        warnings.push(...(systemPlan.warnings || []).filter(message=>!message.startsWith('Cable run length')));
        selected['Solar panel'] = {
          item: panelSource.product,
          quantity: systemPlan.array.panels,
          sizingBasis: `Shared catalog sizing engine: preliminary layout of ${systemPlan.array.parallel} parallel string(s) × ${systemPlan.array.series} panel(s) in series (${systemPlan.array.arrayWp} Wp) to meet the ${Number(design.pv).toFixed(2)} kWp estimate.${mpptSummary ? ` Proposed MPPT inputs: ${mpptSummary}.` : ''} Confirm cold-weather Voc, actual string-to-MPPT layout and current limits on site.`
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
    const estimates = priceCandidates(candidates, selected, preferredIds, design, requiredVA, requiredSurgeVA, warnings);
    const quotedInverter = preferredIds.ProtectionInverter && catalog.find(item => item.id === preferredIds.ProtectionInverter && item.category === 'Inverter');
    const sameInverter = !quotedInverter || quotedInverter.id === selected.Inverter?.item.id;
    const suggestions = suggestProtection({ catalog: available, design,
      selected: quotedInverter ? { Inverter: { item: quotedInverter } } : { ...estimates, ...selected },
      systemPlan: sameInverter ? systemPlan : null, existing: sameInverter ? accessories : [] });
    if (suggestions.length) warnings.push('Protection items are budget suggestions. Confirm circuit, cable, earthing, fault ratings and coordination before installation.');
    if (sameInverter) accessories.push(...suggestions);
    else return { version: 'catalog-plan-1', selected, estimates, accessories: suggestions, pvProtection: null, warnings: [...new Set(warnings)] };
    for (const [category, estimate] of Object.entries(estimates)) warnings.push(category + ' · ' + estimate.item.name + ': ' + estimate.sizingBasis);
    return { version: 'catalog-plan-1', selected, estimates, accessories, pvProtection: systemPlan?.pvProtection ?? null, warnings: [...new Set(warnings)] };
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
    const hardStops = [];
    function block(reason) {
      hardStops.push(reason);
      warnings.push(reason);
    }
    for (const line of lines) {
      const item = catalog.find(p=>p.id===line.catalogId);
      if (!['Breaker','SPD'].includes(item?.category)) continue;
      if (!(Number(line.price)>0)) warnings.push(item.name+' has no selling price.');
      if (!catalogSpecs.normalize(item.category,item.technicalSpecs||{}).ready) warnings.push(item.name+' needs complete protection ratings.');
      if (!line.reviewRequired) warnings.push(item.name+' was added manually. Check its circuit and coordination.');
    }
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
    const arrayWatts = panelSpecs.reduce((sum, row) => sum + (Number(row.specs?.specs?.wp) || 0) * (Number(row.line.qty) || 0), 0);
    const targetWp = Number(design.raw?.pvTarget) * 1000;
    if (arrayWatts > 0 && targetWp > arrayWatts + 1e-6) {
      warnings.push('The quoted panels fall below the one-day solar recovery target. Review panel count, allow more recharge time, or check another charging source.');
    }

    if (inverter && inverterSpecs?.ready && panelRows.length && panelSpecs.every(row => row.specs?.ready)) {
      const { vdcMax, mpptMin, mpptMax, maxPvInputW, maxIscPerMppt } = inverterSpecs.specs;
      if (arrayWatts > maxPvInputW) block(`Selected solar array (${arrayWatts} W) exceeds the inverter’s recorded maximum PV input (${maxPvInputW} W). Check the inverter manufacturer’s limits before issue.`);
      for (const { product, line, specs } of panelSpecs) {
        const { voc, vmp, isc, wp } = specs.specs;
        const quantity = Math.max(1, Number(line.qty) || 1);
        if (Number(product.capacity) > 0 && Math.abs(Number(product.capacity) - wp) > 1) warnings.push(`${product.name}: the catalog capacity (${product.capacity} W) differs from the datasheet-rated power (${wp} W). Confirm the correct module before issue.`);
        if (voc > vdcMax) block(`${product.name}: one panel’s recorded Voc (${voc} V) exceeds the inverter’s maximum PV voltage (${vdcMax} V). Do not use this pairing without manufacturer confirmation.`);
        const minSeries = Math.ceil(mpptMin / vmp);
        const maxSeries = Math.min(Math.floor(mpptMax / vmp), Math.floor(vdcMax / voc));
        if (minSeries > maxSeries) block(`${product.name}: the recorded panel Vmp/Voc does not produce a series count inside this inverter’s MPPT and voltage limits.`);
        else if (quantity < minSeries) block(`${product.name}: the quote has ${quantity} panel(s), fewer than the ${minSeries} needed to reach the inverter’s recorded MPPT minimum at STC.`);
        else if (!panelStringPlan(quantity, minSeries, maxSeries, inverterSpecs.specs.nMppt)) warnings.push(`${product.name}: the quoted total of ${quantity} panels cannot be divided into whole strings inside the recorded STC MPPT window using one string per MPPT. Confirm the final string layout and current limits.`);
        else warnings.push(`${product.name}: a preliminary ${minSeries}–${maxSeries} panels per string fits the recorded STC voltage window. Cold-weather Voc correction, string allocation, and parallel-string current still need design review.`);
        if (isc > maxIscPerMppt) block(`${product.name}: panel Isc (${isc} A) exceeds the inverter’s recorded maximum Isc per MPPT (${maxIscPerMppt} A).`);
      }
    }

    if (inverter && battery) {
      const inv = inverterSpecs;
      const bat = normalized.get(battery.product.id);
      if (inv?.ready && bat?.ready && inv.specs.systemV !== bat.specs.moduleV) warnings.push(`Battery module voltage (${bat.specs.moduleV} V) differs from inverter DC bus voltage (${inv.specs.systemV} V). Confirm the manufacturer-approved battery series/parallel arrangement and BMS compatibility.`);
      if (inv?.ready && bat?.ready && Number(battery.line.qty) > 1) warnings.push('Battery quantity is estimated from kWh capacity. Confirm that the quoted quantity and its series/parallel arrangement are approved for the inverter and battery BMS.');
    }

    if (electricalRows.some(row => row.product.category === 'Cable')) warnings.push('Sunwise uses the entered route and approved current rating. It does not calculate cable ampacity from site conditions. Confirm installation method, temperature derating, voltage drop, fault level, and local requirements before issue.');
    if (electricalRows.some(row => row.product.category === 'Breaker')) warnings.push('Breaker selections are preliminary inventory matches. Verify the correct circuit role, manufacturer limits, protection coordination, fault level, installation conditions, and applicable standards with a qualified engineer.');
    if (!inverter) warnings.push(`No in-stock inverter was selected for the ${Number(design.inverter) || 'calculated'} kVA recommendation.`);
    if (!panelRows.length) warnings.push('No catalog solar panel is linked to this quote, so PV voltage and array compatibility could not be checked.');
    return { status: warnings.length ? 'review-required' : 'no-recorded-electrical-checks', warnings: [...new Set(warnings)], hardStops: [...new Set(hardStops)] };
  }

  return { cleanProtection, protectionFields, reviewQuote, recommendPanelQuantity, planCatalogEquipment, selectQuoteDefaults };
});
