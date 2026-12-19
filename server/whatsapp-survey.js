'use strict';

const WHATSAPP_AI_CONSENT_VERSION = '2026-12-v1';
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

module.exports = {
  WHATSAPP_AI_CONSENT_VERSION,
  surveyDraftSchema,
  normalizeSurveyDraft,
  surveyDraftMissingFields
};
