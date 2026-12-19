'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const { copilotClaimsCompletedMutation } = require('../server/copilot-safety');

test('copilot mutation-claim evaluator covers explicit claims and safe guidance', () => {
  const scenarios = JSON.parse(fs.readFileSync(path.join(__dirname, 'fixtures', 'copilot-mutation-claims-evaluation.json'), 'utf8'));
  assert.ok(scenarios.length >= 35, 'the deterministic evaluation corpus should remain broad');
  const ids = new Set();
  for (const scenario of scenarios) {
    assert.ok(!ids.has(scenario.id), `scenario IDs must be unique: ${scenario.id}`);
    ids.add(scenario.id);
    assert.equal(copilotClaimsCompletedMutation(scenario.answer), scenario.claim, scenario.id);
  }
});
