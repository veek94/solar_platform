'use strict';

const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const sizing = require('../shared/sizing.js');

const FORMAT = 'sunwise-engineering-golden-cases-v1';
const OUTPUT_KEYS = Object.freeze(['inverterKva', 'batteryKwh', 'pvKwp']);
const REVIEW_VERDICTS = new Set(['suitable', 'revise', 'insufficient_source_data']);

function loadBrowserSizing() {
  const root = {};
  root.globalThis = root;
  const sharedPath = path.join(__dirname, '..', 'shared', 'sizing.js');
  const facadePath = path.join(__dirname, '..', 'sizing-core.js');
  vm.runInNewContext(fs.readFileSync(sharedPath, 'utf8'), root, { filename: sharedPath });
  vm.runInNewContext(fs.readFileSync(facadePath, 'utf8'), root, { filename: facadePath });
  if (!root.SunwiseSizing) throw new Error('Could not load the browser sizing facade.');
  return root.SunwiseSizing;
}

const browserSizing = loadBrowserSizing();

function isNumber(value) {
  return typeof value === 'number' && Number.isFinite(value);
}

function validDate(value) {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const date = new Date(`${value}T00:00:00.000Z`);
  return Number.isFinite(date.valueOf()) && date.toISOString().slice(0, 10) === value;
}

function requiredSurveyFields(input) {
  const missing = [];
  if (!input || typeof input !== 'object' || Array.isArray(input)) return ['input'];
  if (!['detailed', 'aggregate'].includes(input.mode)) missing.push('input.mode');
  if (!isNumber(input.peakSunHours) || input.peakSunHours < 0.5 || input.peakSunHours > 8) missing.push('input.peakSunHours');
  if (typeof input.offGrid !== 'boolean') missing.push('input.offGrid');
  if (!input.window || !Number.isInteger(input.window.start) || !Number.isInteger(input.window.end)) missing.push('input.window.start/end');
  const profile = input.profile;
  if (!profile || !['night', 'day', 'evening'].every(key => isNumber(profile[key]) && profile[key] >= 0 && profile[key] <= 1)
    || Math.abs((profile?.night ?? 0) + (profile?.day ?? 0) + (profile?.evening ?? 0) - 1) > 1e-6) {
    missing.push('input.profile');
  }
  if (input.params != null && !sizing.isSizingParamsValid(input.params)) missing.push('input.params');

  if (input.mode === 'detailed') {
    if (!Array.isArray(input.appliances) || input.appliances.length === 0) missing.push('input.appliances');
    else input.appliances.forEach((appliance, index) => {
      const prefix = `input.appliances[${index}]`;
      if (!appliance || !isNumber(appliance.qty) || appliance.qty < 1) missing.push(`${prefix}.qty`);
      if (!appliance || !isNumber(appliance.watts) || appliance.watts < 0) missing.push(`${prefix}.watts`);
      if (!appliance || !isNumber(appliance.hours) || appliance.hours < 0 || appliance.hours > 24) missing.push(`${prefix}.hours`);
      if (!appliance || !isNumber(appliance.backupHours) || appliance.backupHours < 0 || appliance.backupHours > 24) missing.push(`${prefix}.backupHours`);
      if (!appliance || typeof appliance.isMotor !== 'boolean') missing.push(`${prefix}.isMotor`);
      if (!appliance || !isNumber(appliance.useFactor) || appliance.useFactor < 0 || appliance.useFactor > 1) missing.push(`${prefix}.useFactor`);
      if (!appliance || !isNumber(appliance.dutyCycle) || appliance.dutyCycle < 0 || appliance.dutyCycle > 1) missing.push(`${prefix}.dutyCycle`);
      if (appliance?.isMotor && (!isNumber(appliance.surgeMult) || appliance.surgeMult < 1)) missing.push(`${prefix}.surgeMult`);
    });
  }

  if (input.mode === 'aggregate') {
    const aggregate = input.aggregate;
    if (!aggregate || !isNumber(aggregate.dailyEnergyKwh) || aggregate.dailyEnergyKwh <= 0) missing.push('input.aggregate.dailyEnergyKwh');
    if (!aggregate || !isNumber(aggregate.peakLoadKw) || aggregate.peakLoadKw <= 0) missing.push('input.aggregate.peakLoadKw');
    if (!aggregate || !isNumber(aggregate.backupHours) || aggregate.backupHours < 1 || aggregate.backupHours > 24) missing.push('input.aggregate.backupHours');
  }
  return [...new Set(missing)];
}

function reviewMetadata(review, approved) {
  const missing = [];
  if (!review || typeof review !== 'object' || Array.isArray(review)) return { documented: false, missing: ['review'] };
  if (typeof review.reviewer !== 'string' || !review.reviewer.trim()) missing.push('review.reviewer');
  if (typeof review.role !== 'string' || !/engineer/i.test(review.role)) missing.push('review.role (qualified engineer required)');
  if (!validDate(review.reviewedAt)) missing.push('review.reviewedAt');
  if (typeof review.sourceReference !== 'string' || !review.sourceReference.trim()) missing.push('review.sourceReference');
  if (!REVIEW_VERDICTS.has(review.verdict)) missing.push('review.verdict');
  for (const key of OUTPUT_KEYS) if (!isNumber(approved?.[key]) || approved[key] <= 0) missing.push(`engineerApproved.${key}`);
  return {
    documented: missing.length === 0 && review.verdict !== 'insufficient_source_data',
    missing
  };
}

function calculateWith(engine, input) {
  const params = input.params || sizing.DEFAULT_SIZING_PARAMS;
  const context = { window: input.window, profile: input.profile, offGrid: input.offGrid };
  const result = input.mode === 'aggregate'
    ? engine.calculateAggregateLoadDesign(input.aggregate, input.peakSunHours, params, context)
    : engine.calculateDesign(input.appliances, input.peakSunHours, params, context);
  return {
    sizingVersion: result.sizingVersion,
    assumptionsUsed: result.assumptions,
    recommended: { inverterKva: result.inverter, batteryKwh: result.battery, pvKwp: result.pv }
  };
}

function calculate(input) {
  const server = calculateWith(sizing, input);
  const browser = calculateWith(browserSizing, input);
  return {
    ...server,
    browserServerParity: JSON.stringify(browser) === JSON.stringify(server)
  };
}

function variance(actual, approved) {
  if (!isNumber(actual) || !isNumber(approved) || approved <= 0) return null;
  return Number((((actual - approved) / approved) * 100).toFixed(2));
}

function evaluateGoldenCases(dataset) {
  if (!dataset || typeof dataset !== 'object' || Array.isArray(dataset) || dataset.format !== FORMAT || !Array.isArray(dataset.cases)) {
    throw new TypeError(`Dataset must use format "${FORMAT}" and contain a cases array.`);
  }
  const ids = new Set();
  const cases = dataset.cases.map((record, index) => {
    if (!record || typeof record !== 'object' || Array.isArray(record)) throw new TypeError(`cases[${index}] must be an object.`);
    const id = typeof record.caseId === 'string' ? record.caseId.trim() : '';
    if (!/^[A-Za-z][A-Za-z0-9_-]{0,31}$/.test(id)) throw new TypeError(`cases[${index}].caseId is invalid.`);
    if (ids.has(id)) throw new TypeError(`Duplicate caseId: ${id}.`);
    ids.add(id);

    const missing = requiredSurveyFields(record.input);
    const review = reviewMetadata(record.review, record.engineerApproved);
    const expectedMissing = OUTPUT_KEYS.filter(key => !isNumber(record.engineerApproved?.[key]) || record.engineerApproved[key] <= 0)
      .map(key => `engineerApproved.${key}`);
    const canCalculate = missing.length === 0;
    const result = canCalculate ? calculate(record.input) : null;
    const countsAsDocumentedReviewCandidate = canCalculate && result?.browserServerParity === true && review.documented;
    return {
      caseId: id,
      state: !canCalculate
        ? 'incomplete_input'
        : result?.browserServerParity !== true
          ? 'browser_server_mismatch'
        : record.review?.verdict === 'insufficient_source_data'
          ? 'insufficient_source_data'
          : review.documented ? 'calculated_review_documented' : 'calculated_review_incomplete',
      missing: [...new Set([...missing, ...review.missing, ...expectedMissing])],
      reviewVerdict: REVIEW_VERDICTS.has(record.review?.verdict) ? record.review.verdict : 'unknown',
      calculation: result,
      variancePercent: result && expectedMissing.length === 0
        ? Object.fromEntries(OUTPUT_KEYS.map(key => [key, variance(result.recommended[key], record.engineerApproved[key])]))
        : null,
      countsAsDocumentedReviewCandidate
    };
  });

  const documentedReviewCandidates = cases.filter(record => record.countsAsDocumentedReviewCandidate).length;
  return {
    format: FORMAT,
    caseCount: cases.length,
    documentedReviewCandidates,
    requiredReviewCandidates: 10,
    gateStatus: documentedReviewCandidates >= 10 ? 'human_audit_required' : 'collecting_cases',
    note: 'Computed comparisons are for qualified human review. This tool cannot verify source authenticity, engineer qualifications, electrical-code compliance, or pass a safety gate automatically.',
    cases
  };
}

module.exports = { FORMAT, OUTPUT_KEYS, evaluateGoldenCases };
