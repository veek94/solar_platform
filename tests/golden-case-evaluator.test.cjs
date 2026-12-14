const test = require('node:test');
const assert = require('node:assert/strict');
const sizing = require('../shared/sizing.js');
const { FORMAT, evaluateGoldenCases } = require('../scripts/golden-case-evaluator.js');

const input = {
  mode: 'detailed',
  peakSunHours: 4.5,
  offGrid: true,
  window: { start: 18, end: 24 },
  profile: { night: 0.25, day: 0.5, evening: 0.25 },
  appliances: [
    { name: 'Lamp', qty: 2, watts: 10, hours: 5, backupHours: 4, isMotor: false, useFactor: 1, dutyCycle: 1 },
    { name: 'Freezer', qty: 1, watts: 120, hours: 24, backupHours: 6, isMotor: true, surgeMult: 4, useFactor: 1, dutyCycle: 0.55 }
  ]
};

function dataset(overrides = {}) {
  const computed = sizing.calculateDesign(input.appliances, input.peakSunHours, sizing.DEFAULT_SIZING_PARAMS, {
    window: input.window, profile: input.profile, offGrid: input.offGrid
  });
  return {
    format: FORMAT,
    cases: [{
      caseId: 'G01',
      input: structuredClone(input),
      engineerApproved: { inverterKva: computed.inverter + 0.5, batteryKwh: computed.battery, pvKwp: computed.pv },
      review: null,
      ...overrides
    }]
  };
}

test('golden evaluator compares current sizing with reviewed design values without auto-passing', () => {
  const result = evaluateGoldenCases(dataset());
  assert.equal(result.caseCount, 1);
  assert.equal(result.cases[0].state, 'calculated_review_incomplete');
  assert.equal(result.cases[0].calculation.sizingVersion, sizing.DESIGN_SIZING_VERSION);
  assert.equal(result.cases[0].calculation.browserServerParity, true);
  assert.equal(result.cases[0].variancePercent.batteryKwh, 0);
  assert.equal(result.cases[0].variancePercent.pvKwp, 0);
  assert.equal(result.documentedReviewCandidates, 0);
  assert.equal(result.gateStatus, 'collecting_cases');
  assert.match(result.note, /cannot verify source authenticity/);
});

test('unknown survey readings stay incomplete and never become zero-valued assumptions', () => {
  const record = dataset().cases[0];
  record.input.appliances[1].watts = null;
  const result = evaluateGoldenCases({ format: FORMAT, cases: [record] });
  assert.equal(result.cases[0].state, 'incomplete_input');
  assert.equal(result.cases[0].calculation, null);
  assert.ok(result.cases[0].missing.includes('input.appliances[1].watts'));
});

test('documented engineer review is only a candidate for human audit, never an automatic gate pass', () => {
  const record = dataset().cases[0];
  record.review = {
    reviewer: 'Reviewer initials',
    role: 'Qualified electrical engineer',
    reviewedAt: '2026-12-01',
    verdict: 'revise',
    sourceReference: 'redacted-survey.pdf, page 2'
  };
  const result = evaluateGoldenCases({ format: FORMAT, cases: [record] });
  assert.equal(result.documentedReviewCandidates, 1);
  assert.equal(result.cases[0].countsAsDocumentedReviewCandidate, true);
  assert.equal(result.gateStatus, 'collecting_cases');
});

test('review metadata cannot make a case count when its survey input is incomplete', () => {
  const record = dataset().cases[0];
  record.input.appliances[0].watts = null;
  record.review = {
    reviewer: 'Reviewer initials', role: 'Qualified electrical engineer', reviewedAt: '2026-12-01',
    verdict: 'suitable', sourceReference: 'redacted-survey.pdf'
  };
  const result = evaluateGoldenCases({ format: FORMAT, cases: [record] });
  assert.equal(result.cases[0].state, 'incomplete_input');
  assert.equal(result.cases[0].countsAsDocumentedReviewCandidate, false);
  assert.equal(result.documentedReviewCandidates, 0);
});

test('evaluator validates aggregate surveys and rejects duplicate case IDs', () => {
  const aggregate = {
    caseId: 'G02',
    input: {
      mode: 'aggregate', peakSunHours: 4.5, offGrid: false,
      window: { start: 18, end: 24 }, profile: { night: 0.25, day: 0.5, evening: 0.25 },
      aggregate: { dailyEnergyKwh: 4, peakLoadKw: 1, backupHours: 6 }
    },
    engineerApproved: { inverterKva: 1, batteryKwh: 2, pvKwp: 1 }, review: null
  };
  const output = evaluateGoldenCases({ format: FORMAT, cases: [aggregate] });
  assert.equal(output.cases[0].state, 'calculated_review_incomplete');
  assert.equal(output.cases[0].calculation.browserServerParity, true);
  assert.throws(() => evaluateGoldenCases({ format: FORMAT, cases: [aggregate, aggregate] }), /Duplicate caseId/);
  assert.throws(() => evaluateGoldenCases({ format: 'wrong', cases: [] }), /must use format/);
});

test('ten documented reviews still require a separate human gate audit', () => {
  const records = Array.from({ length: 10 }, (_, index) => {
    const record = dataset().cases[0];
    record.caseId = `G${String(index + 1).padStart(2, '0')}`;
    record.review = {
      reviewer: 'Reviewer initials',
      role: 'Qualified electrical engineer',
      reviewedAt: '2026-12-01',
      verdict: 'suitable',
      sourceReference: `redacted-${record.caseId}.pdf`
    };
    return record;
  });
  const result = evaluateGoldenCases({ format: FORMAT, cases: records });
  assert.equal(result.documentedReviewCandidates, 10);
  assert.equal(result.gateStatus, 'human_audit_required');
  assert.match(result.note, /cannot verify source authenticity/);
});
