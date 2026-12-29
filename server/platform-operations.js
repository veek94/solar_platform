'use strict';

const { parseMetricsWindow, privacyKey, TRAFFIC_SOURCES, PRODUCT_EVENT_NAMES } = require('./product-metrics');
const { effectivePlan } = require('./plan-billing');

const safeText = (value, max = 160) => typeof value === 'string' ? value.trim().slice(0, max) : '';
const validTime = value => Number.isFinite(Date.parse(value)) ? Date.parse(value) : null;

function accountOverview({ installers = [], events = [], from, to, query = '', plan = 'all', page = 1, recentOnly = false, now = new Date() }) {
  const window = parseMetricsWindow(from, to, now);
  if (!['all', 'free', 'pro', 'founding'].includes(plan)) throw new Error('Choose a supported plan.');
  if (!Number.isSafeInteger(page) || page < 1 || page > 100000 || typeof recentOnly !== 'boolean' || typeof query !== 'string' || query.length > 100)
    throw new Error('Invalid account filters.');
  const activity = new Map();
  for (const event of events) {
    if (!event?.installerKey || !PRODUCT_EVENT_NAMES.includes(event.name)) continue;
    const time = validTime(event.createdAt);
    if (time === null || time > now.getTime()) continue;
    const prior = activity.get(event.installerKey);
    if (!prior || time > prior.time) activity.set(event.installerKey, { time, name: event.name });
  }
  const rows = installers.filter(item => item && typeof item.id === 'string').map(item => {
    const key = privacyKey('installerId', item.id), last = activity.get(key);
    const created = validTime(item.createdAt);
    const workspace = item.workspace || {};
    return {
      id: item.id,
      name: safeText(item.name), business: safeText(item.businessProfile?.businessName),
      email: safeText(item.email, 254), plan: effectivePlan(item.plan || 'free', item.paidThrough, now.toISOString().slice(0, 10)),
      createdAt: created === null ? null : new Date(created).toISOString(),
      lastActivityAt: last ? new Date(last.time).toISOString() : null,
      lastActivity: last?.name || null,
      projects: Array.isArray(workspace.projects) ? workspace.projects.length : 0,
      invoices: Array.isArray(workspace.invoices) ? workspace.invoices.length : 0
    };
  });
  const inWindow = row => row.createdAt && Date.parse(row.createdAt) >= window.start && Date.parse(row.createdAt) < window.endExclusive;
  const counts = { total: rows.length, registered: rows.filter(inWindow).length,
    free: rows.filter(row => row.plan === 'free').length, paid: rows.filter(row => row.plan !== 'free').length };
  const term = query.trim().toLowerCase();
  const filtered = rows.filter(row => (!recentOnly || inWindow(row)) && (plan === 'all' || row.plan === plan)
    && (!term || [row.name, row.business, row.email].some(value => value.toLowerCase().includes(term))))
    .sort((a, b) => (b.createdAt || '').localeCompare(a.createdAt || '') || a.email.localeCompare(b.email));
  const pageSize = 25, pages = Math.max(1, Math.ceil(filtered.length / pageSize)), current = Math.min(page, pages);
  return { counts, page: current, pages, matched: filtered.length, accounts: filtered.slice((current - 1) * pageSize, current * pageSize) };
}

function trafficOverview({ events = [], from, to, now = new Date() }) {
  const window = parseMetricsWindow(from, to, now);
  const sources = Object.fromEntries(TRAFFIC_SOURCES.map(source => [source, 0]));
  const counts = { views: 0, startClicks: 0, whatsappClicks: 0, pricingViews: 0 };
  const step = Math.max(1, Math.ceil(window.days / 12)) * 86400000, buckets = [];
  for (let start = window.start; start < window.endExclusive; start += step) {
    buckets.push({ from: new Date(start).toISOString().slice(0, 10),
      toExclusive: new Date(Math.min(start + step, window.endExclusive)).toISOString().slice(0, 10), views: 0 });
  }
  for (const event of events) {
    const time = validTime(event?.createdAt);
    if (time === null || time < window.start || time >= window.endExclusive) continue;
    if (event.name === 'landing_view') {
      counts.views++;
      sources[TRAFFIC_SOURCES.includes(event.source) ? event.source : 'unknown']++;
      const bucket = buckets[Math.floor((time - window.start) / step)];
      if (bucket) bucket.views++;
    }
    if (event.name === 'cta_start_free') counts.startClicks++;
    if (event.name === 'cta_whatsapp') counts.whatsappClicks++;
    if (event.name === 'pricing_view') counts.pricingViews++;
  }
  return { counts, sources, buckets };
}

module.exports = { TRAFFIC_SOURCES, accountOverview, trafficOverview };
