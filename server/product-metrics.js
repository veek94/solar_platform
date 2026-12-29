'use strict';

const crypto = require('node:crypto');

const PRODUCT_EVENT_NAMES = Object.freeze([
  'signup_completed', 'quote_sent', 'quote_accepted', 'invoice_issued', 'payment_recorded',
  'whatsapp_share', 'project_created', 'login'
]);
const MARKETING_EVENT_NAMES = Object.freeze(['landing_view', 'cta_start_free', 'cta_whatsapp', 'pricing_view', 'first_quote_sent']);
const TRAFFIC_SOURCES = Object.freeze(['direct', 'search', 'social', 'whatsapp', 'referral', 'unknown']);
const ALLOWED_EVENT_NAMES = new Set([...PRODUCT_EVENT_NAMES, ...MARKETING_EVENT_NAMES]);
const PAYMENT_METHODS = new Set(['payment_link', 'virtual_account', 'installer_confirmed_transfer', 'cash', 'other']);
const DAY_MS = 24 * 60 * 60 * 1000;

function privacyKey(kind, value) {
  if (typeof value !== 'string' || !value) return '';
  return crypto.createHash('sha256').update(`sunwise-analytics-v1:${kind}:${value}`).digest('hex');
}

function createProductEvent(name, createdAt = new Date().toISOString(), context = {}) {
  if (!ALLOWED_EVENT_NAMES.has(name)) throw new Error('Unknown product event.');
  const timestamp = new Date(createdAt);
  if (!Number.isFinite(timestamp.getTime())) throw new Error('Event timestamp is invalid.');
  const event = { name, createdAt: timestamp.toISOString() };
  if (name === 'landing_view' && TRAFFIC_SOURCES.includes(context.source)) event.source = context.source;
  for (const [field, source] of [['installerKey', 'installerId'], ['projectKey', 'projectId'], ['invoiceKey', 'invoiceId']]) {
    if (context[source]) event[field] = privacyKey(source, String(context[source]));
  }
  if (['quote_sent', 'quote_accepted'].includes(name) && event.projectKey) {
    const revision = context.quoteRevision;
    event.quoteRevision = Number.isSafeInteger(revision) && revision >= 1 ? revision : 1;
  }
  if (Number.isSafeInteger(context.amountKobo) && context.amountKobo >= 0) event.amountKobo = context.amountKobo;
  if (typeof context.method === 'string' && PAYMENT_METHODS.has(context.method)) event.method = context.method;
  if (typeof context.fullyPaid === 'boolean') event.fullyPaid = context.fullyPaid;
  return event;
}

function parseMetricsWindow(from, to, now = new Date()) {
  const validDate = value => {
    if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
    const date = new Date(`${value}T00:00:00.000Z`);
    return Number.isFinite(date.getTime()) && date.toISOString().slice(0, 10) === value;
  };
  if (!validDate(from) || !validDate(to)) throw new Error('Choose valid start and end dates in YYYY-MM-DD format.');
  const start = Date.parse(`${from}T00:00:00.000Z`), end = Date.parse(`${to}T00:00:00.000Z`);
  if (end <= start) throw new Error('The end date must be after the start date.');
  if (end - start > 366 * DAY_MS) throw new Error('Choose a date range of one year or less.');
  if (end > now.getTime() + DAY_MS) throw new Error('The end date cannot be in the future.');
  return { from, to, start, endExclusive: end, days: (end - start) / DAY_MS };
}

function calculateProductMetrics({ installers = [], events = [], aiUsageLog = [], from, to, now = new Date() }) {
  const window = parseMetricsWindow(from, to, now);
  const timestamp = event => Date.parse(event?.createdAt);
  const inWindow = event => timestamp(event) >= window.start && timestamp(event) < window.endExclusive;
  const safeEvents = Array.isArray(events) ? events.filter(event => event && ALLOWED_EVENT_NAMES.has(event.name) && Number.isFinite(timestamp(event))) : [];
  const sent = safeEvents.filter(event => event.name === 'quote_sent' && event.installerKey && event.projectKey);
  const quoteKey = event => `${event.installerKey}:${event.projectKey}:${Number.isSafeInteger(event.quoteRevision) && event.quoteRevision >= 1 ? event.quoteRevision : 1}`;
  const accepted = new Set(safeEvents.filter(event => event.name === 'quote_accepted' && event.installerKey && event.projectKey)
    .map(quoteKey));
  const accounts = Array.isArray(installers) ? installers.filter(item => item && typeof item.id === 'string' && Number.isFinite(Date.parse(item.createdAt))) : [];
  const accountByKey = new Map(accounts.map(item => [privacyKey('installerId', item.id), item]));
  const matureCohort = accounts.filter(item => {
    const createdAt = Date.parse(item.createdAt);
    return createdAt >= window.start && createdAt < window.endExclusive && createdAt <= now.getTime() - 7 * DAY_MS;
  });
  const activated = matureCohort.filter(item => {
    const key = privacyKey('installerId', item.id), createdAt = Date.parse(item.createdAt);
    return sent.some(event => event.installerKey === key && timestamp(event) >= createdAt && timestamp(event) <= createdAt + 7 * DAY_MS);
  }).length;
  const sentInWindow = sent.filter(inWindow);
  const sentQuoteKeys = new Set(sentInWindow.map(quoteKey));
  const activeKeysInWindow = new Set(sentInWindow.map(event => event.installerKey));
  const activeInstallerMonths = new Set(safeEvents
    .filter(event => inWindow(event) && event.installerKey && PRODUCT_EVENT_NAMES.includes(event.name))
    .map(event => `${new Date(timestamp(event)).toISOString().slice(0, 7)}:${event.installerKey}`));
  const acceptedQuotes = [...sentQuoteKeys].filter(key => accepted.has(key)).length;

  const aiUsage = Array.isArray(aiUsageLog) ? aiUsageLog.filter(item => item && typeof item.installerId === 'string'
    && item.installerId.length > 0 && Number.isSafeInteger(item.costKobo) && item.costKobo >= 0
    && Number.isFinite(Date.parse(item.createdAt)) && inWindow(item)) : [];
  for (const item of aiUsage) {
    activeInstallerMonths.add(`${new Date(Date.parse(item.createdAt)).toISOString().slice(0, 7)}:${privacyKey('installerId', item.installerId)}`);
  }
  const aiCostKobo = aiUsage.reduce((sum, item) => sum + item.costKobo, 0);
  const aiCostPerActiveInstallerMonthKobo = activeInstallerMonths.size
    ? aiCostKobo / activeInstallerMonths.size : null;

  const payments = safeEvents.filter(event => event.name === 'payment_recorded' && inWindow(event) && Number.isSafeInteger(event.amountKobo) && event.amountKobo >= 0);
  const totalReceipts = payments.reduce((sum, event) => sum + event.amountKobo, 0);
  const SunwiseReceipts = payments.filter(event => ['payment_link', 'virtual_account'].includes(event.method))
    .reduce((sum, event) => sum + event.amountKobo, 0);

  const issued = safeEvents.filter(event => event.name === 'invoice_issued' && inWindow(event) && event.invoiceKey);
  const fullyPaidAt = new Map();
  for (const event of safeEvents) {
    if (event.name !== 'payment_recorded' || event.fullyPaid !== true || !event.invoiceKey) continue;
    const prior = fullyPaidAt.get(event.invoiceKey);
    if (!prior || timestamp(event) < timestamp(prior)) fullyPaidAt.set(event.invoiceKey, event);
  }
  const paymentDurations = issued.flatMap(event => {
    const paid = fullyPaidAt.get(event.invoiceKey);
    if (!paid || timestamp(paid) < timestamp(event)) return [];
    return [(timestamp(paid) - timestamp(event)) / DAY_MS];
  }).sort((a, b) => a - b);
  const medianDays = paymentDurations.length
    ? (paymentDurations.length % 2 ? paymentDurations[(paymentDurations.length - 1) / 2] : (paymentDurations[paymentDurations.length / 2 - 1] + paymentDurations[paymentDurations.length / 2]) / 2)
    : null;

  const activeRecent = new Set(sent.filter(event => timestamp(event) >= now.getTime() - 30 * DAY_MS && timestamp(event) <= now.getTime()).map(event => event.installerKey));
  const paidRecent = [...activeRecent].filter(key => {
    const account = accountByKey.get(key);
    return account && typeof account.paidThrough === 'string' && account.paidThrough >= now.toISOString().slice(0, 10);
  }).length;

  const retainedCohort = accounts.filter(item => {
    const createdAt = Date.parse(item.createdAt);
    return createdAt >= window.start && createdAt < window.endExclusive && createdAt <= now.getTime() - 90 * DAY_MS;
  });
  const retained = retainedCohort.filter(item => {
    const key = privacyKey('installerId', item.id), createdAt = Date.parse(item.createdAt);
    return sent.some(event => event.installerKey === key && timestamp(event) >= createdAt + 60 * DAY_MS && timestamp(event) <= createdAt + 90 * DAY_MS);
  }).length;

  const ratio = (numerator, denominator) => denominator ? numerator / denominator : null;
  return {
    window: { from: window.from, toExclusive: window.to, days: window.days },
    metrics: [
      { key: 'activation_7d', label: '7-day activation', value: ratio(activated, matureCohort.length), kind: 'ratio', numerator: activated, denominator: matureCohort.length, target: 0.6, targetLabel: 'Hypothesis: ≥60%' },
      { key: 'quotes_per_active_installer', label: 'Quotes per active installer', value: ratio(sentQuoteKeys.size, activeKeysInWindow.size), kind: 'number', numerator: sentQuoteKeys.size, denominator: activeKeysInWindow.size, target: 3, targetLabel: 'Hypothesis: ≥3 / month' },
      { key: 'quote_to_accepted', label: 'Quote-to-accepted rate', value: ratio(acceptedQuotes, sentQuoteKeys.size), kind: 'ratio', numerator: acceptedQuotes, denominator: sentQuoteKeys.size, target: null, targetLabel: 'Establish a baseline' },
      { key: 'share_via_sunwise', label: 'Receipt value through Sunwise', value: ratio(SunwiseReceipts, totalReceipts), kind: 'ratio', numeratorKobo: SunwiseReceipts, denominatorKobo: totalReceipts, target: 0.3, targetLabel: 'Phase 2 hypothesis: ≥30%' },
      { key: 'median_days_to_paid', label: 'Median days to fully paid', value: medianDays, kind: 'days', numerator: paymentDurations.length, denominator: paymentDurations.length, target: null, targetLabel: 'Baseline' },
      { key: 'paid_conversion', label: 'Paid conversion of active installers', value: ratio(paidRecent, activeRecent.size), kind: 'ratio', numerator: paidRecent, denominator: activeRecent.size, target: 0.3, targetLabel: 'Hypothesis: ≥30%' },
      { key: 'retention_90d', label: '90-day quote retention', value: ratio(retained, retainedCohort.length), kind: 'ratio', numerator: retained, denominator: retainedCohort.length, target: 0.7, targetLabel: 'Hypothesis: ≥70%' },
      { key: 'ai_cost_per_active_installer_month', label: 'AI cost per active installer-month', value: aiCostPerActiveInstallerMonthKobo, kind: 'currency_kobo', totalKobo: aiCostKobo, activeInstallerMonths: activeInstallerMonths.size, target: null, targetLabel: 'Measured provider usage over the selected dates' }
    ]
  };
}

// Calculate each point using the same definitions as the headline cards.
// The paid-conversion card is a current rolling 30-day snapshot. Historical
// subscription status is not recorded, so a historical series would mislead.
function calculateMetricTrend(options, key) {
  const allowed = ['activation_7d', 'quotes_per_active_installer', 'quote_to_accepted',
    'share_via_sunwise', 'median_days_to_paid', 'retention_90d', 'ai_cost_per_active_installer_month'];
  if (key === 'paid_conversion') return [];
  if (!allowed.includes(key)) throw new Error('Choose a supported metric.');
  const window = parseMetricsWindow(options.from, options.to, options.now);
  const step = Math.max(1, Math.ceil(window.days / 12)) * DAY_MS;
  const dateString = time => new Date(time).toISOString().slice(0, 10);
  const points = [];
  for (let start = window.start; start < window.endExclusive; start += step) {
    const end = Math.min(start + step, window.endExclusive);
    const from = dateString(start), to = dateString(end);
    const metric = calculateProductMetrics({ ...options, from, to }).metrics.find(item => item.key === key);
    points.push({ from, toExclusive: to, value: metric.value,
      ...(Number.isFinite(metric.numerator) ? { numerator: metric.numerator, denominator: metric.denominator } : {}) });
  }
  return points;
}

module.exports = { PRODUCT_EVENT_NAMES, MARKETING_EVENT_NAMES, TRAFFIC_SOURCES, createProductEvent, calculateProductMetrics, calculateMetricTrend, parseMetricsWindow, privacyKey };
