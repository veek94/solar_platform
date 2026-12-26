'use strict';

const WHATSAPP_AI_CONSENT_VERSION = '2026-12-v2';
const { normalizeBackupWindow } = require('./agent-survey');

const surveyDraftSchema = Object.freeze({
  type: 'object',
  additionalProperties: false,
  required: ['customerName', 'customerPhone', 'projectName', 'address', 'city', 'state', 'backupWindow', 'appliances'],
  properties: {
    customerName: { type: ['string', 'null'] },
    customerPhone: { type: ['string', 'null'] },
    projectName: { type: ['string', 'null'] },
    address: { type: ['string', 'null'] },
    city: { type: ['string', 'null'] },
    state: { type: ['string', 'null'] },
    backupWindow: {
      type: 'object', additionalProperties: false, required: ['start', 'end'],
      properties: {
        start: { type: ['integer', 'null'], minimum: 0, maximum: 23 },
        end: { type: ['integer', 'null'], minimum: 0, maximum: 24 }
      }
    },
    appliances: {
      type: 'array',
      maxItems: 40,
      items: {
        type: 'object',
        additionalProperties: false,
        required: ['name', 'qty', 'watts', 'hoursPerDay', 'backupHours'],
        properties: {
          name: { type: 'string' },
          qty: { type: ['integer', 'null'] },
          watts: { type: ['number', 'null'] },
          hoursPerDay: { type: ['number', 'null'] },
          backupHours: { type: ['number', 'null'] }
        }
      }
    }
  }
});

function cleanOptionalText(value, maxLength, label) {
  if (value === null) return null;
  if (typeof value !== 'string') throw new Error(`${label} must be text or null.`);
  const text = value.replace(/[\u0000-\u001f\u007f]/g, ' ').replace(/\s+/g, ' ').trim();
  if (!text) return null;
  if (text.length > maxLength) throw new Error(`${label} is too long.`);
  return text;
}

function cleanOptionalNumber(value, min, max, label) {
  if (value === null) return null;
  if (typeof value !== 'number' || !Number.isFinite(value) || value < min || value > max) {
    throw new Error(`${label} is outside the supported range.`);
  }
  return value;
}

function normalizeSurveyDraft(value) {
  if (!value || typeof value !== 'object' || Array.isArray(value)
    || Object.keys(value).some(key => !['customerName', 'customerPhone', 'projectName', 'address', 'city', 'state', 'backupWindow', 'appliances'].includes(key))) {
    throw new Error('The AI survey draft has an unsupported structure.');
  }
  if (!Array.isArray(value.appliances) || value.appliances.length > 40) throw new Error('The AI survey draft has an invalid appliance list.');
  const appliances = value.appliances.map(item => {
    if (!item || typeof item !== 'object' || Array.isArray(item)
      || Object.keys(item).some(key => !['name', 'qty', 'watts', 'hoursPerDay', 'backupHours'].includes(key))) {
      throw new Error('An appliance in the AI survey draft is invalid.');
    }
    const name = cleanOptionalText(item.name, 120, 'Appliance name');
    if (!name) throw new Error('An appliance name is missing.');
    if (item.qty !== null && (!Number.isInteger(item.qty) || item.qty < 1 || item.qty > 10000)) throw new Error('Appliance quantity is outside the supported range.');
    return {
      name,
      qty: item.qty,
      watts: cleanOptionalNumber(item.watts, 1, 1_000_000, 'Appliance wattage'),
      hoursPerDay: cleanOptionalNumber(item.hoursPerDay, 0, 24, 'Daily use'),
      backupHours: cleanOptionalNumber(item.backupHours, 0, 24, 'Backup hours')
    };
  });
  return {
    customerName: cleanOptionalText(value.customerName, 120, 'Customer name'),
    customerPhone: cleanOptionalText(value.customerPhone, 40, 'Customer phone'),
    projectName: cleanOptionalText(value.projectName, 160, 'Project name'),
    address: cleanOptionalText(value.address, 240, 'Installation address'),
    city: cleanOptionalText(value.city, 100, 'City'),
    state: cleanOptionalText(value.state, 80, 'State'),
    backupWindow: normalizeBackupWindow(value.backupWindow),
    appliances
  };
}

function surveyDraftMissingFields(draft) {
  const missing = [];
  for (const [key, label] of [
    ['customerName', 'customer name'], ['customerPhone', 'customer phone'],
    ['projectName', 'project name'], ['address', 'installation address'], ['city', 'city'], ['state', 'state']
  ]) if (!draft[key]) missing.push(label);
  if (!draft.backupWindow || draft.backupWindow.start === null || draft.backupWindow.end === null) missing.push('backup window start and end');
  if (!draft.appliances.length) missing.push('at least one appliance');
  draft.appliances.forEach((appliance, index) => {
    if (appliance.qty === null) missing.push(`${appliance.name} quantity`);
    for (const [key, label] of [['watts', 'wattage'], ['hoursPerDay', 'daily-use hours'], ['backupHours', 'backup hours']]) {
      if (appliance[key] === null) missing.push(`${appliance.name} ${label}`);
    }
  });
  return missing;
}

// Strict local fallback for guided surveys. Only explicitly stated numbers are used.
function readGuidedLoads(job, state) {
  if (!job.quoteIntake || job.quoteCorrection || !job.backupAnswerId || !job.locationAnswerId ||
      job.messages.length !== job.sourceMessageIds.length || !job.backupAnswer || !job.locationAnswer) return null;
  const entries = job.messages.filter(entry => entry.id !== job.backupAnswerId && entry.id !== job.locationAnswerId);
  const appliances = [];
  const key = name => name.toLowerCase().replace(/s$/, '');
  for (const entry of entries) {
    const lines = entry.message.split(/[\n;]+|,\s*(?=\d+\s+[a-z])(?!\d+\s*(?:w|kw|watts?|hrs?|hours?|h)\b)/i).map(s=>s.trim()).filter(Boolean);
    for (const line of lines) {
      const shared = /^(\d+(?:\.\d+)?)\s*(?:hours?|hrs?|h)\s+each[.!]?$/i.exec(line);
      if (shared && appliances.length && appliances.every(row=>row.hoursPerDay === null)) {
        for (const row of appliances) row.hoursPerDay = Number(shared[1]);
        continue;
      }
      const load = /^(\d{1,5})\s*(?:x\s+|×\s*)?([a-z][a-z -]{0,45}?)(?:[\s,:-]+(?:at\s+)?(\d+(?:\.\d+)?)\s*(kw|watts?|w)(?:\s+each)?)?(?:[\s,:-]+(?:for\s+)?(\d+(?:\.\d+)?)\s*(?:hours?|hrs?|h)(?:\s*(?:each|daily|per day|\/day))?)?[.!]?$/i.exec(line);
      if (!load || /\b(?:and|plus|or|except|remove|change|backup|hours?|hrs?)\b/i.test(load[2])) return null;
      appliances.push({name:load[2].trim(),qty:Number(load[1]),watts:load[3] ? Number(load[3]) * (load[4].toLowerCase()==='kw'?1000:1) : null,
        hoursPerDay:load[5] ? Number(load[5]) : null,backupHours:null});
    }
  }
  if (!appliances.length || appliances.length > 40) return null;
  const answer = job.backupAnswer.trim();
  const duration = /^(.*?)(?:\s+for\s+|[,\s]+|^)(\d+(?:\.\d+)?)\s*(?:hours?|hrs?|h)[.!]?$/i.exec(answer);
  const subject = (duration ? duration[1] : answer).trim();
  const hours = duration ? Number(duration[2]) : null;
  if (/^(none|nothing|no backup)$/i.test(answer)) {
    for (const row of appliances) row.backupHours = 0;
  } else if (hours !== null && (/^(all|everything|all appliances)$/i.test(subject) || (!subject && appliances.length === 1))) {
    for (const row of appliances) row.backupHours = hours;
  } else {
    const named = /^(?:(\d+)\s+)?([a-z][a-z -]*)$/i.exec(subject);
    const matches = named ? appliances.filter(row=>key(row.name)===key(named[2]) && (!named[1] || row.qty===Number(named[1]))) : [];
    if (matches.length === 1) {
      matches[0].backupHours = hours;
      appliances.sort((a,b)=>Number(b===matches[0])-Number(a===matches[0]));
    }
  }
  const customer = job.customerDetails || {};
  return normalizeSurveyDraft({customerName:customer.customerName || null, customerPhone:customer.customerPhone || null,
    address:customer.address || null,city:null,state:state || null,projectName:null,backupWindow:{start:null,end:null},appliances});
}

module.exports = {
  readGuidedLoads,
  WHATSAPP_AI_CONSENT_VERSION,
  surveyDraftSchema,
  normalizeSurveyDraft,
  surveyDraftMissingFields
};
