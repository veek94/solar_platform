'use strict';

const { createHash, randomBytes } = require('node:crypto');
const { planCatalogEquipment, cleanProtection } = require('../quote-review');

const core = ['Inverter', 'Battery', 'Solar panel'];
const timeLimit = 24 * 60 * 60 * 1000;
const maxKobo = 100_000_000_000;
const maxLines = 20;
const siteFields = {
  'input voltage': ['acInputVoltageV', 50, 1000],
  'input phases': ['acInputPhaseCount', 1, 3],
  'input route': ['acInputCableRunM', 0.1, 500],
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
const siteDetailsHelp = 'Site details are optional for a draft. Reply 1 phase or 3 phase for the inverter output. For a verified protection match, enter measured or approved site values. Reply SITE DETAILS ADVANCED for the format.';
const advancedSiteDetailsHelp = 'Use measured or approved values. Example: SITE DETAILS ac voltage=230; ac phases=1; ac route=5; ac max load=16; ac fault=3; ac max breaker=25; ac poles=2. Route is metres, load and breaker are amps, fault is kA. Use input for AC input, ac for output, battery or solar for DC circuits.';

const routes = [
  ['batteryCableRunM','Battery','battery',/^(?:battery|batt|bat)(?: to (?:the )?inverter)?\b/i],
  ['pvCableRunM','Solar','pv',/^(?:solar(?: panels?| array)?|panels?|pv)(?: to (?:the )?inverter)?\b/i],
  ['acInputCableRunM','AC input','input',/^(?:ac\s*)?in(?:put)?\b/i],
  ['acCableRunM','AC output','ac',/^(?:ac\s*)?out(?:put)?\b/i]
];
function cableQuestion(site = {}) {
  const missing = routes.filter(([key]) => !site[key]);
  if (!missing.length) return '';
  return 'One-way cable lengths in metres?\n' + missing.map(([,name,role]) => '• ' + name + (role === 'battery' || role === 'pv' ? ' to inverter' : '')).join('\n')
    + '\nReply in that order, e.g. ' + missing.map(row => [2,15,5,8][routes.indexOf(row)]).join(', ') + '. Or reply SKIP.';
}

function readRoutes(input, site = {}) {
  if (/^(?:use\s+)?\d+\s*(?:panels?|pcs?)[.!]?$/i.test(input)) return null;
  const explicit = /^cables?\b/i.test(input);
  const body = input.replace(/^cables?\s*[:=]?\s*/i,'').trim();
  const missing = routes.filter(([key]) => !site[key]);
  const values = {};
  const parts = body.replace(/\s+(?:and\s+)?(?=(?:battery|solar|pv|panels?|ac\s*(?:in|out)(?:put)?)\b)/gi, ',').split(/[,;\n]+/).map(s => s.trim()).filter(Boolean);
  const labelled = parts.some(part => routes.some(row => row[3].test(part)));
  const single = missing.length === 1 && /^\d+(?:\.\d+)?\s*(?:metres?|meters?|m)?$/i.test(body);
  if (!single && !labelled && !explicit && (site.routesSkipped || !missing.length || !/^\d/.test(body) || !/[,;\n]|\d(?:m|metres?|meters?)?\s+\d/i.test(body))) return null;
  const list = labelled ? parts : body.replace(/\s+and\s+/gi,' ').replace(/\s*(?:metres?|meters?|m)\b/gi,'').split(/[,;\s]+/);
  const order = list.length === 4 ? routes : missing;
  if (!labelled && (list.length !== order.length || (!single && !explicit && list.length < 2))) return explicit ? false : null;
  for (const [index, part] of list.entries()) {
    const route = labelled ? routes.find(row => row[3].test(part)) : order[index];
    if (!route || Object.hasOwn(values,route[0])) return false;
    const raw = part.replace(route[3],'').trim().replace(/^(?:cable\s*)?(?:is\s+|[:=]\s*)?/i, '');
    const match = /^(\d+(?:\.\d+)?)\s*(?:m|metres?|meters?)?$/i.exec(raw);
    if (!match || Number(match[1]) < 0.1 || Number(match[1]) > 500) return false;
    values[route[0]] = Number(match[1]);
  }
  return { ...site, ...values, routesSkipped:false };
}

function installationSummary(quote) {
  const site = quote.installation || {};
  const recorded = routes.filter(([key]) => site[key]);
  if (!recorded.length) return '';
  const pending = recorded.map(([,name,role]) => {
    const types = role === 'battery' ? ['Cable','Breaker'] : ['Cable','Breaker','SPD'];
    const absent = types.filter(type => !quote.lines.some(line => line.role === role && line.category === type));
    return absent.length ? name + ' · ' + absent.join(', ') : '';
  }).filter(Boolean);
  return ['*One-way routes*', recorded.map(([key,name]) => name + ' ' + site[key] + ' m').join(' · '),
    pending.length ? 'Excluded pending ratings or stock checks:\n' + pending.join('\n') + '\nReview protection in Sunwise or reply SITE DETAILS HELP.' : 'Verify protection and cable ratings before installation.'
  ].join('\n');
}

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
      if (value < min || value > max || (['acPhaseCount','acInputPhaseCount'].includes(key) && ![1, 3].includes(value))) return null;
      result[key] = value;
      continue;
    }
    const circuit = /^(input|ac|battery|solar) (.+)$/.exec(name);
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
    ...(planned?.accessories || []).map(({ item, quantity, role, sizingBasis }) => {
      const line = lineFromItem(item, quantity, true);
      const circuit = routes.find(row => row[2] === role)[1];
      const specs = item.technicalSpecs;
      const rating = /budget candidate/i.test(sizingBasis) ? ''
        : item.category === 'Cable' ? specs.csa + ' mm² per m'
        : item.category === 'Breaker' ? specs.ratedA + ' A' : 'SPD ' + specs.uc + ' V';
      return { ...line, role, sizingBasis, label: circuit + ' · ' + line.label + (rating ? ' · ' + rating : '') +
        (line.provisional || /budget candidate/i.test(sizingBasis) ? ' (protection to verify)' : '') };
    })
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
    const priced = prior?.lines.find(previous => previous.role === line.role && previous.catalogId === line.catalogId && previous.inventoryVersion === line.inventoryVersion);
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
      inverter: design.inverter, battery: design.battery, pv: design.pv, recovery: design.recovery,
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
  const { energy, backupEnergy, peak, inverter, battery, pv, arrayKwp, recovery } = quote.sizing;
  const sizing = [
    '*Preliminary sizing:*',
    `• Daily energy: ${energy} kWh/day`,
    Number.isFinite(backupEnergy) ? `• Backup energy: ${backupEnergy} kWh` : '',
    recovery ? `• Solar recovery: ${recovery.sunnyDays} sunny day after the outage. Allow ${recovery.ordinarySolarKwh} kWh for ordinary use and ${recovery.rechargeSolarKwh} kWh for recharging. Estimated array yield: ${recovery.arrayYieldKwh} kWh/day.` : '',
    recovery && arrayKwp > 0 && arrayKwp < pv ? 'The quoted array is below the rounded solar target. Check the panel count, recharge time, or a compatible grid charger.' : '',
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
  const phasePrompt = !quote.scope && ![1,3].includes(Number(quote.installation?.acPhaseCount)) &&
    !quote.installation?.phaseSkipped ? 'Is the inverter single phase or three phase? Reply 1 phase or 3 phase, or SKIP PHASE to continue without AC protection suggestions.' : '';
  const routesPrompt = !quote.scope && !quote.installation?.routesSkipped &&
    (!quote.panelChoice || quote.panelChoice.chosen) && quote.lines.every(line => line.unitKobo != null)
    ? cableQuestion(quote.installation) : '';
  const issue = routesPrompt || blockReason(quote, installer);
  const total = quote.lines.reduce((sum, line) => sum + line.qty * (line.unitKobo || 0), 0);
  return [
    sizing, loadSummary, !issue ? `For ${quote.draft.customerName} · ${quote.draft.address}` : '', lines.join('\n'),
    issue && lines.length && quote.lines.every(line => line.unitKobo != null) ? 'Draft total: ' + naira(total) : '',
    installationSummary(quote),
    !quote.scope && (quote.installation?.routesSkipped || !cableQuestion(quote.installation)) ? 'Reply PARTS to choose other accessories from inventory.' : '',
    quote.lines.some(line => line.role && line.category === 'Cable') ? 'Cable quantities allow two conductors plus 10%. Check earth wires and actual runs.' : '',
    issue || `${quote.scope}\nTotal: ${naira(total)}. Reply APPROVE QUOTE ${quoteRef(quote)} to receive the PDF here.`,
    (!quote.panelChoice || quote.panelChoice.chosen) ? phasePrompt : '',
    !issue ? 'To revise a load, begin your reply with CHANGE. To swap an item, use SWAP item number TO exact inventory name.' : ''
  ].filter(Boolean).join('\n\n');
}

function accessoryMenu(quote, catalog, page) {
  const available = catalog.filter(item => item.supplierImportOnly !== true &&
    ['In stock', 'Low stock'].includes(item.stock) &&
    /^(?:accessor(?:y|ies)|connectors?|mounting hardware|balance of systems.*|protection|fuse|cable|breaker|spd|mc4|trunking|end clamp|mid clamp)$/i.test(item.category) &&
    !quote.lines.some(line => line.catalogId === item.id));
  const start = (page - 1) * 10;
  const rows = available.slice(start, start + 10);
  quote.partMenu = rows.map(item => ({ id: item.id, version: inventoryVersion(item) }));
  if (!rows.length) return 'No more in-stock accessories to show. Check My inventory for availability.';
  return [
    '*Optional parts · verify suitability*',
    ...rows.map((item,i) => {
      const line = lineFromItem(item, 1, false);
      return (i+1) + '. ' + line.label + ' · ' + (line.unitKobo ? naira(line.unitKobo) : 'price needed');
    }),
    'Reply PART 1 x 2 for two of the first item.',
    available.length > start + rows.length ? 'More items: PARTS ' + (page + 1) : ''
  ].filter(Boolean).join('\n');
}

function handleQuoteReply(quote, installer, message, customerParser) {
  const input = message.trim();
  const catalog = installer.workspace?.catalog || [];
  const parts = /^parts(?:\s+([1-9]\d{0,3}))?$/i.exec(input);
  if (quote.sizing && parts) return { text: accessoryMenu(quote, catalog, Number(parts[1] || 1)) };
  const part = /^part\s+(\d{1,2})(?:\s*[x×]\s*([1-9]\d{0,3}))?$/i.exec(input);
  if (quote.sizing && part) {
    const entry = quote.partMenu?.[Number(part[1]) - 1];
    const item = entry && catalog.find(row => row.id === entry.id);
    if (!item || inventoryVersion(item) !== entry.version || quote.lines.some(line => line.catalogId === item.id)) {
      return { text: 'Reply PARTS for the current list before adding an item.' };
    }
    if (quote.lines.length >= maxLines) return { text: 'The quotation is full. Review the current lines before adding another item.' };
    quote.lines.push(lineFromItem(item, Number(part[2] || 1), false));
    quote.scope = null;
    quote.revision++;
    return { text: quotationText(quote, installer) };
  }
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
  if (quote.sizing) {
    const phase = /^(?:(?:it(?:'s| is)|inverter(?: is)?)\s+)?(single|one|1|three|3)\s*[- ]?\s*phase[.!]?$/i.exec(input);
    if (phase) return { rebuild: true, installation: { ...quote.installation,
      acPhaseCount: /^(?:three|3)$/i.test(phase[1]) ? 3 : 1, phaseSkipped: false } };
    if (/^skip phase[.!]?$/i.test(input)) return { rebuild: true,
      installation: { ...quote.installation, phaseSkipped: true } };
  }
  if (quote.sizing && /^skip[.!]?$/i.test(input) && cableQuestion(quote.installation)) {
    return { rebuild: true, installation: { ...quote.installation, routesSkipped: true } };
  }
  if (quote.sizing && !/^(?:price|change|site details|customer|add|swap|remove)\b/i.test(input)
      && !(parseNaira(input) && quote.lines.some(line => line.unitKobo == null))) {
    const installation = readRoutes(input, quote.installation);
    if (installation === false) return { text: 'Use one-way metres from 0.1 to 500. Example: Battery 2m, solar 15m, AC input 5m, AC output 8m.' };
    if (installation) return { rebuild:true, installation };
  }
  const site = /^site details(?:\s+|$)([\s\S]*)$/i.exec(input);
  if (site) {
    if (/^advanced$/i.test(site[1].trim())) return { text: advancedSiteDetailsHelp };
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
