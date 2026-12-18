'use strict';

const assert = require('node:assert/strict');
const test = require('node:test');
const { surveyNoteSchema, normalizeSurveyNoteDraft, surveyNoteMissingFields } = require('../server/agent-survey');

test('manual survey schema contains no customer identity, address, or contact fields', () => {
  assert.deepEqual(Object.keys(surveyNoteSchema.properties), ['projectName', 'city', 'state', 'type', 'appliances']);
  assert.deepEqual(Object.keys(surveyNoteSchema.properties.appliances.items.properties), ['name', 'qty', 'watts', 'hoursPerDay', 'backupHours']);
});

test('manual survey draft normalizes listed fields and leaves absent measurements unknown', () => {
  const draft = normalizeSurveyNoteDraft({
    projectName: '  Ajah home  ', city: 'Lekki', state: 'lagos', type: 'Residential',
    appliances: [
      { name: 'Freezer', qty: 2, watts: 180, hoursPerDay: 8, backupHours: 5 },
      { name: 'TV', qty: null, watts: null, hoursPerDay: null, backupHours: null }
    ]
  }, ['Lagos', 'Ogun']);
  assert.equal(draft.projectName, 'Ajah home');
  assert.equal(draft.state, 'Lagos');
  assert.equal(draft.appliances[1].watts, null);
  assert.ok(surveyNoteMissingFields(draft).includes('customer phone'));
  assert.ok(surveyNoteMissingFields(draft).includes('TV wattage'));
});

test('manual survey validation rejects invented fields and unsafe engineering values', () => {
  assert.throws(() => normalizeSurveyNoteDraft({ projectName: null, city: null, state: null, type: null, customerName: 'Private', appliances: [] }), /unsupported structure/);
  assert.throws(() => normalizeSurveyNoteDraft({ projectName: null, city: null, state: null, type: null, appliances: [{ name: 'Freezer', qty: 1, watts: 0, hoursPerDay: null, backupHours: null }] }), /wattage/);
  assert.throws(() => normalizeSurveyNoteDraft({ projectName: null, city: null, state: null, type: null, appliances: [{ name: 'Freezer', qty: 0, watts: null, hoursPerDay: null, backupHours: null }] }), /quantity/);
});
