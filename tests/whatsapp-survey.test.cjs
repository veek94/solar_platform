'use strict';

const assert = require('node:assert/strict');
const test = require('node:test');
const {
  WHATSAPP_AI_CONSENT_VERSION, surveyDraftSchema,
  normalizeSurveyDraft, surveyDraftMissingFields
} = require('../server/whatsapp-survey');

const validDraft = {
  customerName: 'Amina Yusuf', customerPhone: null, projectName: null,
  address: null, city: 'Lagos', state: 'Lagos',
  appliances: [{ name: 'Freezer', qty: 2, watts: null, hoursPerDay: null, backupHours: null }]
};

test('WhatsApp survey schema requires every field but leaves unstated survey values null', () => {
  assert.equal(surveyDraftSchema.additionalProperties, false);
  assert.deepEqual(surveyDraftSchema.required, ['customerName', 'customerPhone', 'projectName', 'address', 'city', 'state', 'appliances']);
  assert.deepEqual(normalizeSurveyDraft(validDraft), validDraft);
});

test('WhatsApp survey draft reports missing details without inventing sizing values', () => {
  assert.deepEqual(surveyDraftMissingFields(validDraft), [
    'customer phone', 'project name', 'installation address', 'Freezer wattage',
    'Freezer daily-use hours', 'Freezer backup hours'
  ]);
});

test('WhatsApp survey draft validation rejects invented or unsafe appliance inputs', () => {
  assert.throws(() => normalizeSurveyDraft({ ...validDraft, appliances: [{ name: 'Freezer', qty: 0, watts: null, hoursPerDay: null, backupHours: null }] }), /quantity/);
  assert.throws(() => normalizeSurveyDraft({ ...validDraft, appliances: [{ name: 'Freezer', qty: 1, watts: 100, hoursPerDay: 25, backupHours: null }] }), /Daily use/);
  assert.throws(() => normalizeSurveyDraft({ ...validDraft, unexpected: true }), /unsupported structure/);
  assert.equal(WHATSAPP_AI_CONSENT_VERSION, '2026-12-v1');
});
