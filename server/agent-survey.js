'use strict';

const surveyNoteSchema = Object.freeze({
  type: 'object',
  additionalProperties: false,
  required: ['projectName', 'city', 'state', 'type', 'backupWindow', 'appliances'],
  properties: {
    projectName: { type: ['string', 'null'] },
    city: { type: ['string', 'null'] },
    state: { type: ['string', 'null'] },
    type: { type: ['string', 'null'], enum: ['Residential', 'Commercial', null] },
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

function optionalText(value, maximum, label) {
  if (value === null) return null;
  if (typeof value !== 'string') throw new Error(`${label} must be text or null.`);
  const cleaned = value.replace(/[\u0000-\u001f\u007f]/g, ' ').replace(/\s+/g, ' ').trim();
  if (!cleaned) return null;
  if (cleaned.length > maximum) throw new Error(`${label} is too long.`);
  return cleaned;
}

function optionalNumber(value, minimum, maximum, label) {
  if (value === null) return null;
  if (typeof value !== 'number' || !Number.isFinite(value) || value < minimum || value > maximum) {
    throw new Error(`${label} is outside the supported range.`);
  }
  return value;
}

function normalizeSurveyNoteDraft(value, stateNames = []) {
  const allowed = ['projectName', 'city', 'state', 'type', 'backupWindow', 'appliances'];
  if (!value || typeof value !== 'object' || Array.isArray(value) || Object.keys(value).some(key => !allowed.includes(key))) {
    throw new Error('The survey draft has an unsupported structure.');
  }
  if (!Array.isArray(value.appliances) || value.appliances.length > 40) throw new Error('The survey draft has an invalid appliance list.');
  const states = new Map(stateNames.map(name => [String(name).toLocaleLowerCase('en'), String(name)]));
  const statedState = optionalText(value.state, 80, 'State');
  const state = statedState ? states.get(statedState.toLocaleLowerCase('en')) || null : null;
  const type = value.type === 'Residential' || value.type === 'Commercial' ? value.type : null;
  const backupWindow = normalizeBackupWindow(value.backupWindow);
  const appliances = value.appliances.map(item => {
    if (!item || typeof item !== 'object' || Array.isArray(item)
      || Object.keys(item).some(key => !['name', 'qty', 'watts', 'hoursPerDay', 'backupHours'].includes(key))) {
      throw new Error('An appliance in the survey draft is invalid.');
    }
    const name = optionalText(item.name, 120, 'Appliance name');
    if (!name) throw new Error('An appliance name is missing.');
    if (item.qty !== null && (!Number.isInteger(item.qty) || item.qty < 1 || item.qty > 10000)) throw new Error('Appliance quantity is outside the supported range.');
    return {
      name,
      qty: item.qty,
      watts: optionalNumber(item.watts, 1, 1_000_000, 'Appliance wattage'),
      hoursPerDay: optionalNumber(item.hoursPerDay, 0, 24, 'Daily use'),
      backupHours: optionalNumber(item.backupHours, 0, 24, 'Backup hours')
    };
  });
  return {
    projectName: optionalText(value.projectName, 160, 'Project name'),
    city: optionalText(value.city, 100, 'City'),
    state,
    type,
    backupWindow,
    appliances
  };
}

function normalizeBackupWindow(value) {
  if (!value || typeof value !== 'object' || Array.isArray(value)
    || Object.keys(value).some(key => !['start', 'end'].includes(key))) {
    throw new Error('The backup window must contain only start and end hours.');
  }
  const hour = (input, maximum, label) => {
    if (input === null) return null;
    if (!Number.isInteger(input) || input < 0 || input > maximum) throw new Error(`${label} is outside the supported range.`);
    return input;
  };
  return { start: hour(value.start, 23, 'Backup start'), end: hour(value.end, 24, 'Backup end') };
}

function surveyNoteMissingFields(draft) {
  const missing = [];
  for (const [key, label] of [
    ['projectName', 'project name'], ['city', 'city'], ['state', 'Nigerian state'], ['type', 'project type']
  ]) if (!draft[key]) missing.push(label);
  if (!draft.backupWindow || draft.backupWindow.start === null || draft.backupWindow.end === null) missing.push('backup window start and end');
  if (!draft.appliances.length) missing.push('at least one appliance');
  draft.appliances.forEach(appliance => {
    if (appliance.qty === null) missing.push(`${appliance.name} quantity`);
    for (const [key, label] of [['watts', 'wattage'], ['hoursPerDay', 'daily-use hours'], ['backupHours', 'backup hours']]) {
      if (appliance[key] === null) missing.push(`${appliance.name} ${label}`);
    }
  });
  missing.push('customer name', 'customer phone', 'installation address');
  return [...new Set(missing)];
}

module.exports = { surveyNoteSchema, normalizeSurveyNoteDraft, surveyNoteMissingFields, normalizeBackupWindow };
