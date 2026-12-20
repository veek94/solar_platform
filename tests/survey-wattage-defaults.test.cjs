'use strict';

const assert = require('node:assert/strict');
const test = require('node:test');
const { applyPriorSurveyWattageDefaults } = require('../server/survey-wattage-defaults');

function draft(appliances) {
  return { projectName: 'New survey', appliances };
}

function appliance(name, watts = null) {
  return { name, qty: 1, watts, hoursPerDay: null, backupHours: null };
}

test('fills only missing wattage from an exact appliance match in the latest saved appliance survey', () => {
  const current = draft([appliance('Freezer'), appliance('TV', 75), appliance('Water pump')]);
  const { draft: result, wattageDefaults } = applyPriorSurveyWattageDefaults(current, [
    { id: 'newest', name: 'Ajah survey', createdAt: '2026-12-20T10:00:00.000Z', appliances: [appliance(' freezer ', 180), appliance('TV', 90)] },
    { id: 'older', name: 'Older survey', createdAt: '2026-12-01T10:00:00.000Z', appliances: [appliance('Water pump', 750)] }
  ]);
  assert.equal(result.appliances[0].watts, 180);
  assert.equal(result.appliances[1].watts, 75, 'explicit current survey wattage is preserved');
  assert.equal(result.appliances[2].watts, 750, 'uses the most recent recorded wattage for this exact name in older survey history');
  assert.deepEqual(wattageDefaults, [
    { applianceIndex: 0, applianceName: 'Freezer', watts: 180, sourceProjectName: 'Ajah survey', sourceProjectCreatedAt: '2026-12-20T10:00:00.000Z' },
    { applianceIndex: 2, applianceName: 'Water pump', watts: 750, sourceProjectName: 'Older survey', sourceProjectCreatedAt: '2026-12-01T10:00:00.000Z' }
  ]);
  assert.equal(current.appliances[0].watts, null, 'input draft is not mutated');
});

test('does not fill ambiguous, invalid, or aggregate-only historical values', () => {
  const { draft: result, wattageDefaults } = applyPriorSurveyWattageDefaults(draft([
    appliance('Freezer'), appliance('TV')
  ]), [
    { surveyMode: 'aggregate', appliances: [appliance('Freezer', 180)] },
    { name: 'Latest survey', appliances: [appliance('Freezer', 180), appliance('Freezer', 200), appliance('TV', 0), appliance('TV', null)] },
    { name: 'Older survey', appliances: [appliance('TV', 75)] }
  ]);
  assert.equal(result.appliances[0].watts, null, 'conflicting historical readings are not collapsed');
  assert.equal(result.appliances[1].watts, 75, 'uses the most recent valid wattage previously recorded for the name');
  assert.deepEqual(wattageDefaults, [{
    applianceIndex: 1, applianceName: 'TV', watts: 75,
    sourceProjectName: 'Older survey', sourceProjectCreatedAt: null
  }]);
});

test('an ambiguous recent survey blocks fallback to an older value for that appliance', () => {
  const { draft: result, wattageDefaults } = applyPriorSurveyWattageDefaults(draft([appliance('Freezer')]), [
    { name: 'Recent survey', appliances: [appliance('Freezer', 180), appliance('Freezer', 200)] },
    { name: 'Older survey', appliances: [appliance('Freezer', 180)] }
  ]);
  assert.equal(result.appliances[0].watts, null);
  assert.deepEqual(wattageDefaults, []);
});

test('requires a normalized draft and does not borrow data from other accounts', () => {
  assert.throws(() => applyPriorSurveyWattageDefaults(null, []), /normalized survey draft/);
  const { draft: result } = applyPriorSurveyWattageDefaults(draft([appliance('Freezer')]), []);
  assert.equal(result.appliances[0].watts, null);
});
