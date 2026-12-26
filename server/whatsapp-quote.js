'use strict';

const { createHash, randomBytes } = require('node:crypto');
const { planCatalogEquipment, cleanProtection } = require('../quote-review');

const core = ['Inverter', 'Battery', 'Solar panel'];
const timeLimit = 24 * 60 * 60 * 1000;
const maxKobo = 100_000_000_000;
const maxLines = 20;
const siteFields = {
  'ac voltage': ['acOutputVoltageV', 50, 1000],
  'ac phases': ['acPhaseCount', 1, 3],
  'ac route': ['acCableRunM', 1, 500],
  'battery route': ['batteryCableRunM', 1, 500],
  'solar route': ['pvCableRunM', 1, 500]
};
const protectionNames = {
  'max load': 'maxLoad', fault: 'fault', 'max breaker': 'limit', poles: 'poles', 'max voltage': 'maxV',
  'spd type': 'mode', 'spd points': 'points', uc: 'uc', up: 'up', discharge: 'discharge',
  impulse: 'impulse', layout: 'layout'
};
const siteDetailsHelp = 'Use measured or approved values. Example: SITE DETAILS ac voltage=230; ac phases=1; ac route=5; ac max load=16; ac fault=3; ac max breaker=25; ac poles=2. Route is metres, load and breaker are amps, fault is kA. Use battery or solar for DC circuits and give battery max voltage if available.';

function parseQuoteSiteDetails(input, prior = {}) {
  const fields = input.trim().split(/[,;\n]+/).filter(field => field.trim());
  if (!fields.length) return null;
  const result = { ...prior, protection: cleanProtection(prior.protection) };
  const seen = new Set();
  for (const field of fields) {
    const match = /^([a-z ]+)\s*=\s*(\d+(?:\.\d+)?)$/i.exec(field.trim());
    if (!match) return null;
    const name = match[1].trim().toLowerCase().replace(/\s+/g, ' ');
    if (seen.has(name)) return null;
    seen.add(name);
    const value = Number(match[2]);
    if (Object.hasOwn(siteFields, name)) {
      const [key, min, max] = siteFields[name];
      if (value < min || value > max || (key === 'acPhaseCount' && ![1, 3].includes(value))) return null;
      result[key] = value;
      continue;
    }
    const circuit = /^(ac|battery|solar) (.+)$/.exec(name);
    if (!circuit || !Object.hasOwn(protectionNames, circuit[2])) return null;
    const role = circuit[1] === 'solar' ? 'pv' : circuit[1], key = protectionNames[circuit[2]];
    if (cleanProtection({ [role]: { [key]: value } })[role][key] !== value) return null;
    result.protection[role][key] = value;
  }
  return result;
}

function text(value, limit = 160) {
  return String(value ?? '').replace(/[\x00-\x1f\x7f]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, limit);
}

function naira(kobo) {
  const format = { minimumFractionDigits: kobo % 100 ? 2 : 0, maximumFractionDigits: 2 };
  return 'NGN ' + (kobo / 100).toLocaleString('en-NG', format);
}

function parseNaira(input) {
  const match = /^(?:price\s*[:=]?\s*)?(?:₦\s*|NGN\s*)?(\d{1,9}|\d{1,3}(?:,\d{3}){1,2})(?:\.(\d{1,2}))?$/i.exec(input.trim());
  if (!match) return null;
  const amount = Number(match[1].replace(/,/g, '')) * 100 + Number((match[2] || '').padEnd(2, '0'));
  return amount > 0 && amount <= maxKobo ? amount : null;
}

function lineFromItem(item, qty, required) {
  const kobo = Math.round(Number(item.price) * 100);
  const unitKobo = Number.isSafeInteger(kobo) && kobo > 0 && kobo <= maxKobo ? kobo : null;
  return {
    catalogId: item.id, category: item.category,
    label: text([item.brand, item.name, item.dimension].filter(Boolean).join(' '), 95),
    qty, unitKobo, required, inventoryVersion: inventoryVersion(item)
  };
}

function arrayNameplate(panel) {
  const watts = Number(panel?.item?.technicalSpecs?.wp ?? panel?.item?.capacity);
  return Number.isFinite(watts) && watts > 0 ? Math.round(watts * panel.quantity) / 1000 : null;
}

function inventoryVersion(item) {
  return createHash('sha256').update(JSON.stringify([
    item.brand, item.name, item.dimension, item.category, item.capacity, item.unit, item.stock,
    item.supplierImportOnly, item.price, item.technicalSpecs
  ])).digest('hex');
}

function createQuoteConversation(draft, design, catalog, now, prior = null, installation = prior?.installation) {
  const planned = design ? planCatalogEquipment({ ...design, installation }, catalog, prior?.preferred || {}) : null;
  const choices = { ...planned?.estimates, ...planned?.selected };
  const estimated = Object.keys(planned?.estimates || {});
  const lines = [
    ...core.filter(category => choices[category]).map(category => {
      const { item, quantity } = choices[category];
      return lineFromItem(item, quantity, true);
    }),
    ...(planned?.accessories || []).map(({ item, quantity }) => lineFromItem(item, quantity, true))
  ];
  // Supplier lists can inform a budget, but cannot prove availability.
  const missing = planned ? core.filter(category => !choices[category]) : [];
  if (missing.length) {
    const supplier = catalog.filter(item => item.supplierImportOnly && item.stock === 'On order');
    const budget = supplier.length && planCatalogEquipment({ ...design, installation },
      supplier.map(item => ({ ...item, stock: 'In stock', supplierImportOnly: false })));
    const targets = { Inverter: design.inverter + ' kVA', Battery: design.battery + ' kWh', 'Solar panel': design.pv + ' kWp array' };
    for (const category of missing) {
      const candidate = budget?.selected?.[category] || budget?.estimates?.[category];
      const source = supplier.find(item => item.id === candidate?.item.id);
      const label = category + ' ' + targets[category] + ' (model pending)';
      const line = source ? lineFromItem(source, candidate.quantity, true)
        : { category, label, qty: 1, unitKobo: null, required: true, inventoryVersion: label };
      if (source) line.label += ' (confirm stock)';
      line.provisional = true;
      lines.push(line);
    }
  }
  const activeItems = catalog.filter(item => ['In stock', 'Low stock'].includes(item.stock) && item.supplierImportOnly !== true);
  for (const manual of prior?.lines.filter(line => !line.required) || []) {
    const item = activeItems.find(row => row.id === manual.catalogId);
    if (item && !lines.some(line => line.catalogId === item.id) && lines.length < maxLines) lines.push(lineFromItem(item, manual.qty, false));
  }
  for (const line of lines) {
    const priced = prior?.lines.find(previous => previous.catalogId === line.catalogId && previous.inventoryVersion === line.inventoryVersion);
    if (priced?.priceOverride) {
      line.unitKobo = priced.unitKobo;
      line.priceOverride = true;
    }
  }
  return {
    id: prior?.id || randomBytes(5).toString('hex').toUpperCase(), revision: (prior?.revision || 0) + 1,
    projectId: prior?.projectId, projectStamp: prior?.projectStamp,
    expiresAt: now + timeLimit, draft, lines,
    preferred: prior?.preferred || {}, installation: installation || {}, scope: null, approved: null,
    panelChoice: planned?.estimates?.['Solar panel']?.alternative || null,
    estimated, missingModels: planned ? core.filter(category => !choices[category]) : [],
    sizing: design ? {
      energy: design.energy, backupEnergy: design.backupEnergy, peak: design.peak,
      inverter: design.inverter, battery: design.battery, pv: design.pv,
      arrayKwp: planned.estimates?.['Solar panel'] ? choices['Solar panel'].amount * choices['Solar panel'].quantity / 1000 : arrayNameplate(planned.selected['Solar panel'])
    } : null
  };
}

function quoteRef(quote) {
  return `Q-${quote.id}-${quote.revision}`;
}

function modelKey(value) {
  return text(value).toLowerCase();
}

function missingApplianceField(draft) {
  for (const [index, row] of draft.appliances.entries()) {
    for (const [key, label] of [['qty', 'quantity'], ['watts', 'wattage per unit'], ['hoursPerDay', 'daily hours'], ['backupHours', 'backup hours (0 if it stays off)']]) {
      if (row[key] == null) return { index, key, label };
    }
  }
  return null;
}

function applianceAnswer(key, input) {
  const unit = key === 'watts' ? 'w|watts?' : key === 'qty' ? 'units?' : 'h|hrs?|hours?';
  const match = new RegExp(`^(\\d+(?:\\.\\d+)?)\\s*(?:${unit})?\\s*[.!]?$`, 'i').exec(input.trim());
  if (!match) return null;
  const value = Number(match[1]);
  if (key === 'qty') return Number.isInteger(value) && value >= 1 && value <= 10_000 ? value : null;
  if (key === 'watts') return value >= 1 && value <= 1_000_000 ? value : null;
  return value >= 0 && value <= 24 ? value : null;
}

function fillSingleBackupAnswer(draft, input) {
  if (!input || draft.appliances.length !== 1) return;
  const [row] = draft.appliances;
  if (row.backupHours != null) return;
  const answer = /^(\d{1,5})\s+([\p{L}][\p{L} -]*?)(?:\s*,\s*|\s+for\s+|\s+)(\d.*)$/iu.exec(input.trim());
  const loadName = value => value.trim().toLowerCase().replace(/s$/, '');
  if (!answer || Number(answer[1]) !== row.qty || loadName(answer[2]) !== loadName(row.name)) return;
  row.backupHours = applianceAnswer('backupHours', answer[3]);
}

function nextMissingSurveyDetail(draft) {
  if (!draft.appliances.length) return 'What appliances should the system power?';
  const missing = missingApplianceField(draft);
  if (missing) return `What should I use for ${text(draft.appliances[missing.index].name, 80)} — ${missing.label}?`;
  if (!draft.state) return 'Which Nigerian state is the site in?';
  return 'Please confirm the site state and the appliance details so I can calculate the sizes.';
}

function quoteStateFromReply(reply, states) {
  const input = String(reply || '').trim().toLowerCase()
    .replace(/^(?:change\s+(?:the\s+)?(?:state|location)\s+to\s+|(?:the\s+)?(?:site|project|location)\s+(?:is\s+)?(?:in\s+)?|(?:we(?:'re| are)|it(?:'s| is))\s+(?:based\s+)?in\s+|(?:state|location)\s*:\s*|in\s+)/, '');
  const parts = input.split(/[,;\n]+/).map(part => part.trim().replace(/\b(?:state|nigeria)\s*[.!?]*$/i, '').replace(/[^a-z]/g, ''));
  const matches = Object.entries(states).filter(([key, entry]) => {
    const state = key.toLowerCase();
    const capital = String(entry.capital || '').toLowerCase().replace(/[^a-z]/g, '');
    return parts.some(part => part && (part === state || part === capital));
  });
  return matches.length === 1 ? matches[0][0] : null;
}

function blockReason(quote, installer) {
  if (!quote.sizing) return `${nextMissingSurveyDetail(quote.draft)} Reply with the detail, or start your correction with “Change”.`;
  const pending = quote.lines.findIndex(line => line.unitKobo === null);
  if (quote.missingModels.length && pending >= 0) {
    return 'What selling price should I use for item ' + (pending + 1) + ', ' + quote.lines[pending].label + ' per unit? Reply in naira.';
  }
  if (quote.missingModels.length) return `Check inventory for ${quote.missingModels.join(', ')}. Use in-stock items with matching specifications or a clear size in the name. Then reply REFRESH QUOTE.`;
  if (quote.panelChoice && !quote.panelChoice.chosen) {
    const {lower,upper,shortfall,excess} = quote.panelChoice;
    const qty = quote.lines.find(line => line.category === 'Solar panel').qty;
    return 'Choose the panel count. Reply ' + (qty-1) + ' panels for ' + lower/1000 + ' kWp (' + shortfall +
      ' W short) or ' + qty + ' panels for ' + upper/1000 + ' kWp (' + excess + ' W above target).';
  }
  if (!quote.draft.customerName || !quote.draft.customerPhone || !quote.draft.address) return 'Send the customer’s name, phone and area in one message, starting with CUSTOMER.';
  if (!text(installer.businessProfile?.businessName) || !text(installer.businessProfile?.phone)) {
    return 'Add your business name and phone in Sunwise Account settings, then reply REFRESH QUOTE.';
  }
  const index = quote.lines.findIndex(line => line.unitKobo === null);
  if (index >= 0) return `What is the selling price per unit for item ${index + 1}, ${quote.lines[index].label}? Reply with the amount in naira, e.g. 85,000.`;
  const total = quote.lines.reduce((sum, line) => sum + line.qty * line.unitKobo, 0);
  if (!Number.isSafeInteger(total) || total <= 0) return 'The total is outside the supported range. Check the line prices and quantities before approving.';
  if (!quote.scope) {
    return 'Reply EQUIPMENT ONLY to quote the listed equipment, or add approved items with ADD 1 x exact inventory name. For automatic protection matching, reply SITE DETAILS HELP. Reply CONFIRM SCOPE when the installation items are included.';
  }
  return null;
}

function quotationText(quote, installer) {
  const loads = quote.draft.appliances.slice(0, 5).map(row => {
    const daily = row.hoursPerDay == null ? '' : `, ${row.hoursPerDay} h/day`;
    const backup = row.backupHours == null ? '' : `, ${row.backupHours} h backup`;
    return `• ${row.qty == null ? '' : `${row.qty} × `}${text(row.name, 35)}${row.watts == null ? '' : ` at ${row.watts} W each`}${daily}${backup}`;
  });
  const loadSummary = loads.length ? `*Loads recorded*\n${loads.join('\n')}${quote.draft.appliances.length > loads.length ? `\n+ ${quote.draft.appliances.length - loads.length} more` : ''}` : '';
  if (!quote.sizing) return [loadSummary, blockReason(quote, installer)].filter(Boolean).join('\n\n');
  const { energy, backupEnergy, peak, inverter, battery, pv, arrayKwp } = quote.sizing;
  const sizing = [
    '*Preliminary sizing:*',
    `• Daily energy: ${energy} kWh/day`,
    Number.isFinite(backupEnergy) ? `• Backup energy: ${backupEnergy} kWh` : '',
    Number.isFinite(peak) ? `• Peak load: ${peak} kW` : '',
    `• Inverter: ${inverter} kVA`,
    `• Battery: ${battery} kWh`,
    `• Solar target: ${pv} kWp`,
    arrayKwp ? `• Selected panels: ${arrayKwp} kWp (${quote.lines.find(line => line.category === 'Solar panel')?.qty || 1} panels) total` : '',
    quote.panelChoice && quote.panelChoice.chosen === quote.panelChoice.lower ? 'Below solar target by ' + quote.panelChoice.shortfall + ' W.' : '',
    quote.estimated?.length ? 'Price estimate only: ' + quote.estimated.join(', ') + '. Verify ratings, voltages and compatibility.' + (quote.estimated.includes('Inverter') ? ' Check kVA separately from kW.' : '') : 'Installer review required.'
  ].filter(Boolean).join('\n');
  const lines = quote.lines.map((line, index) => {
    const cost = line.unitKobo === null ? 'price needed'
      : line.qty === 1 ? naira(line.unitKobo) : `${naira(line.unitKobo)} each = ${naira(line.qty * line.unitKobo)}`;
    return `${index + 1}. ${line.qty} x ${line.label} · ${cost}`;
  });
  const issue = blockReason(quote, installer);
  const total = quote.lines.reduce((sum, line) => sum + line.qty * (line.unitKobo || 0), 0);
  return [
    sizing, loadSummary, !issue ? `For ${quote.draft.customerName} · ${quote.draft.address}` : '', lines.join('\n'),
    issue && lines.length && quote.lines.every(line => line.unitKobo != null) ? 'Draft total: ' + naira(total) : '',
    issue || `${quote.scope}\nTotal: ${naira(total)}. Reply APPROVE QUOTE ${quoteRef(quote)} to receive the PDF here.`,
    !issue ? 'To revise a load, begin your reply with CHANGE. To swap an item, use SWAP item number TO exact inventory name.' : ''
  ].filter(Boolean).join('\n\n');
}

function handleQuoteReply(quote, installer, message, customerParser) {
  const input = message.trim();
  const catalog = installer.workspace?.catalog || [];
  if (/^approve quote\b/i.test(input)) {
    const reason = blockReason(quote, installer);
    if (reason) return { text: reason };
    if (input.toUpperCase() !== `APPROVE QUOTE ${quoteRef(quote)}`) return { text: quotationText(quote, installer) };
    if (quote.lines.some(line => {
      const item = catalog.find(entry => entry.id === line.catalogId);
      return !item || inventoryVersion(item) !== line.inventoryVersion;
    })) return { text: 'Your inventory changed during review. Reply REFRESH QUOTE to see current equipment and prices before approving.' };
    return { approve: true };
  }
  if (/^refresh quote[.!]?$/i.test(input)) return { rebuild: true };
  const site = /^site details(?:\s+|$)([\s\S]*)$/i.exec(input);
  if (site) {
    const installation = parseQuoteSiteDetails(site[1], quote.installation);
    return installation ? { rebuild: true, installation } : { text: siteDetailsHelp };
  }
  const count = /^(?:use\s+)?(\d+)\s*(?:panels?|pcs?)[.!]?$/i.exec(input);
  if (count && quote.panelChoice) {
    const line = quote.lines.find(row => row.category === 'Solar panel');
    const {lower,upper} = quote.panelChoice;
    const watts = upper - lower;
    const total = Number(count[1]) * watts;
    if (total !== lower && total !== upper) return {text:'Choose ' + lower/watts + ' panels or ' + upper/watts + ' panels.'};
    line.qty = Number(count[1]);
    quote.panelChoice.chosen = total;
    quote.sizing.arrayKwp = total/1000;
    quote.scope = null;
  } else if (/^customer[\s:,]+/i.test(input)) {
    const customer = customerParser(input.replace(/^customer[\s:,]+/i, ''));
    if (!customer) return { text: 'Send CUSTOMER, then the name, phone number and area, separated by commas.' };
    Object.assign(quote.draft, customer);
  } else if (/^equipment only[.!]?$/i.test(input)) {
    if (quote.lines.some(line => !line.required)) return { text: 'Remove any installation lines you want to exclude, or reply CONFIRM SCOPE to quote the current list.' };
    quote.scope = 'Equipment listed only. Installation, materials and services not listed are excluded.';
  } else if (/^confirm scope[.!]?$/i.test(input)) {
    if (!quote.lines.some(line => !core.includes(line.category))) return { text: 'Add the installation items you reviewed, or reply EQUIPMENT ONLY to quote the listed equipment.' };
    quote.scope = 'Supply and services as itemized. Work and equipment not listed are excluded.';
  } else if (/^change\s+\S/i.test(input) || (!quote.sizing && !/^approve\b/i.test(input))) {
    const missing = !quote.sizing && missingApplianceField(quote.draft);
    if (missing) {
      const value = applianceAnswer(missing.key, input);
      if (value !== null) {
        quote.draft.appliances[missing.index][missing.key] = value;
        return { rebuild: true };
      }
      if (/^\d+(?:\.\d+)?\s*(?:[a-z]+)?[.!]?$/i.test(input)) {
        return { text: `That value is outside the supported range or uses the wrong unit. ${nextMissingSurveyDetail(quote.draft)}` };
      }
    }
    const pendingQuestion = !/^change\s/i.test(input) && missing
      ? { appliance: quote.draft.appliances[missing.index].name, field: missing.key } : null;
    return { revise: input.replace(/^change\s+/i, ''), pendingQuestion };
  } else {
    const swap = /^swap\s+(\d{1,2})\s+to\s+(.+)$/i.exec(input);
    const add = /^add\s+(\d{1,4})\s*[x×]\s*(.+)$/i.exec(input);
    const remove = /^remove\s+(\d{1,2})$/i.exec(input);
    if (swap || add) {
      const matches = catalog.filter(item => (modelKey(item.name) === modelKey((swap || add)[2])
        || modelKey([item.brand, item.name, item.dimension].filter(Boolean).join(' ')) === modelKey((swap || add)[2]))
        && ['In stock', 'Low stock'].includes(item.stock) && item.supplierImportOnly !== true);
      if (matches.length !== 1) return { text: 'Please use the exact name of one in-stock inventory item.' };
      const item = matches[0];
      if (swap) {
        const row = quote.lines[Number(swap[1]) - 1];
        const category = core.find(key => key === row?.category);
        if (!row || !category) return { text: 'Use SWAP on an inverter, battery or panel line. For other items use REMOVE followed by ADD.' };
        return { rebuild: true, preferred: { ...quote.preferred, [category]: item.id }, expected: { category, id: item.id } };
      }
      if (core.includes(item.category) || /battery$/i.test(item.category) || Number(add[1]) < 1) {
        return { text: 'Inverter, battery and panel quantities come from the sizing calculation. Use SWAP to choose a compatible model.' };
      }
      if (quote.lines.length >= maxLines || quote.lines.some(line => line.catalogId === item.id)) {
        return { text: 'That item is already included or the quote is full. Review the current lines before adding another item.' };
      }
      quote.lines.push(lineFromItem(item, Number(add[1]), false));
      quote.scope = null;
    } else if (remove) {
      const index = Number(remove[1]) - 1;
      const row = quote.lines[index];
      if (!row || row.required) return { text: 'Only installer-added items can be removed. Change the loads or swap a model to recalculate the required equipment.' };
      quote.lines.splice(index, 1);
      quote.scope = null;
    } else {
      const explicitPrice = /^price\s+(\d{1,2})\s*[:=]\s*(.+)$/i.exec(input);
      const line = explicitPrice ? quote.lines[Number(explicitPrice[1]) - 1] : quote.lines.find(row => row.unitKobo === null);
      const amount = parseNaira(explicitPrice ? explicitPrice[2] : input);
      if (!line || amount === null || !quote.sizing) return { text: quotationText(quote, installer) };
      line.unitKobo = amount;
      line.priceOverride = true;
    }
  }
  quote.revision++;
  return { text: quotationText(quote, installer) };
}

function approvedQuote(quote, installer, now) {
  const profile = installer.businessProfile;
  return {
    ref: quoteRef(quote), date: new Date(now).toISOString().slice(0, 10),
    business: { name: text(profile.businessName), phone: text(profile.phone), address: text(profile.address) },
    customer: { name: text(quote.draft.customerName), phone: text(quote.draft.customerPhone), address: text(quote.draft.address) },
    sizing: quote.sizing, scope: quote.scope + (quote.panelChoice && quote.panelChoice.chosen === quote.panelChoice.lower ? ' Selected array is ' + quote.panelChoice.shortfall + ' W below target.' : '') + (quote.estimated?.length ? ' Equipment priced from inventory ratings requires compatibility checks before installation.' : ''), lines: quote.lines.map(({ label, qty, unitKobo }) => ({ label, qty, unitKobo }))
  };
}

module.exports = {
  naira, createQuoteConversation, quoteRef, quotationText, handleQuoteReply, approvedQuote,
  parseQuoteSiteDetails, siteDetailsHelp, fillSingleBackupAnswer, quoteStateFromReply
};
