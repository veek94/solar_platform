'use strict';

const crypto = require('node:crypto');
const { createProductEvent } = require('./product-metrics');

const DEFAULT_LEAD_ROUTING_CONFIG = Object.freeze({
  minimumActiveInstallers: 10,
  activeQuoteDays: 30,
  candidatesPerRound: 3,
  offerHours: 24,
  maximumRounds: 2
});

const DAY_MS = 24 * 60 * 60 * 1000;

function validTimestamp(value) {
  const time = Date.parse(value || '');
  return Number.isFinite(time) ? time : null;
}

function normalizeLocation(value) {
  return String(value || '').normalize('NFKD').replace(/[^a-z0-9]/gi, '').toUpperCase();
}

function validConfig(value = {}) {
  const config = { ...DEFAULT_LEAD_ROUTING_CONFIG, ...value };
  for (const key of Object.keys(DEFAULT_LEAD_ROUTING_CONFIG)) {
    if (!Number.isSafeInteger(config[key]) || config[key] < 1 || config[key] > 10_000) {
      throw new Error(`Lead routing ${key} must be a positive safe integer.`);
    }
  }
  return config;
}

function median(values) {
  if (!values.length) return null;
  const ordered = [...values].sort((a, b) => a - b);
  const middle = Math.floor(ordered.length / 2);
  return ordered.length % 2 ? ordered[middle] : (ordered[middle - 1] + ordered[middle]) / 2;
}

function installerMedianResponseMs(installer, now) {
  const projects = Array.isArray(installer?.workspace?.projects) ? installer.workspace.projects : [];
  const lowerBound = now - 90 * DAY_MS;
  const durations = [];
  for (const project of projects) {
    const messages = Array.isArray(project?.customerMessages) ? project.customerMessages : [];
    for (let index = 0; index < messages.length; index++) {
      const customerAt = validTimestamp(messages[index]?.createdAt);
      if (String(messages[index]?.from || '').toLowerCase() !== 'customer' || customerAt === null || customerAt < lowerBound || customerAt > now) continue;
      for (let replyIndex = index + 1; replyIndex < messages.length; replyIndex++) {
        const reply = messages[replyIndex];
        if (String(reply?.from || '').toLowerCase() === 'customer') break;
        if (String(reply?.from || '').toLowerCase() !== 'installer') continue;
        const replyAt = validTimestamp(reply.createdAt);
        if (replyAt !== null && replyAt >= customerAt && replyAt <= customerAt + 30 * DAY_MS) durations.push(replyAt - customerAt);
        break;
      }
    }
  }
  return median(durations);
}

function installerRating(installer, ratings) {
  const projects = new Set((installer?.workspace?.projects || [])
    .filter(project => ['completed', 'commissioned'].includes(String(project?.status || project?.installationProgress?.stage || '').trim().toLowerCase()))
    .map(project => project?.id).filter(Boolean));
  const seen = new Set();
  const values = [];
  for (const rating of Array.isArray(ratings) ? ratings : []) {
    if (rating?.installerId !== installer?.id || !projects.has(rating.projectId) || seen.has(rating.projectId)
      || !Number.isInteger(rating.stars) || rating.stars < 1 || rating.stars > 5) continue;
    seen.add(rating.projectId);
    values.push(rating.stars);
  }
  return values.length ? values.reduce((sum, value) => sum + value, 0) / values.length : null;
}

function activeLeadInstallers(data, lead, now, config = DEFAULT_LEAD_ROUTING_CONFIG) {
  const safeConfig = validConfig(config);
  const city = normalizeLocation(lead?.city);
  const stateCode = normalizeLocation(lead?.stateCode);
  const lowerBound = now - safeConfig.activeQuoteDays * DAY_MS;
  const events = Array.isArray(data?.events) ? data.events : [];
  return (Array.isArray(data?.installers) ? data.installers : []).flatMap(installer => {
    const profile = installer?.businessProfile || {};
    const verifiedAt = validTimestamp(installer?.verifiedAt);
    if (verifiedAt === null || verifiedAt > now || normalizeLocation(profile.city) !== city
      || normalizeLocation(profile.stateCode) !== stateCode) return [];
    const installerKey = createProductEvent('quote_sent', new Date(now).toISOString(), { installerId: installer.id }).installerKey;
    const hasRecentSentQuote = events.some(event => event?.name === 'quote_sent' && event.installerKey === installerKey
      && validTimestamp(event.createdAt) !== null && validTimestamp(event.createdAt) >= lowerBound
      && validTimestamp(event.createdAt) <= now);
    if (!hasRecentSentQuote) return [];
    return [{
      installerId: installer.id,
      responseMs: installerMedianResponseMs(installer, now),
      rating: installerRating(installer, data.ratings)
    }];
  }).sort((left, right) => (left.responseMs ?? Number.POSITIVE_INFINITY) - (right.responseMs ?? Number.POSITIVE_INFINITY)
    || (right.rating ?? -1) - (left.rating ?? -1)
    || left.installerId.localeCompare(right.installerId));
}

function startLeadOfferRound(data, lead, now, config = DEFAULT_LEAD_ROUTING_CONFIG) {
  const safeConfig = validConfig(config);
  const active = activeLeadInstallers(data, lead, now, safeConfig);
  if (active.length < safeConfig.minimumActiveInstallers) {
    lead.status = 'waitlist';
    lead.activeInstallerCount = active.length;
    return { status: 'waitlist', activeInstallerCount: active.length, offers: [] };
  }
  const round = (Number(lead.round) || 0) + 1;
  if (round > safeConfig.maximumRounds) {
    lead.status = 'expired';
    return { status: 'expired', activeInstallerCount: active.length, offers: [] };
  }
  const previouslyOffered = new Set((Array.isArray(data?.leadOffers) ? data.leadOffers : [])
    .filter(offer => offer?.leadId === lead?.id).map(offer => offer.installerId));
  const candidates = active.filter(candidate => !previouslyOffered.has(candidate.installerId));
  const offeredAt = new Date(now).toISOString();
  const expiresAt = new Date(now + safeConfig.offerHours * 60 * 60 * 1000).toISOString();
  data.leadOffers = Array.isArray(data.leadOffers) ? data.leadOffers : [];
  const offers = candidates.slice(0, safeConfig.candidatesPerRound).map(candidate => ({
    id: crypto.randomUUID(), leadId: lead.id, installerId: candidate.installerId,
    round, offeredAt, expiresAt, respondedAt: null, outcome: null
  }));
  lead.round = round;
  lead.status = offers.length ? 'offered' : 'expired';
  lead.activeInstallerCount = active.length;
  data.leadOffers.push(...offers);
  return { status: lead.status, activeInstallerCount: active.length, offers };
}

function expireLeadOfferRound(data, lead, now, config = DEFAULT_LEAD_ROUTING_CONFIG) {
  const offers = (Array.isArray(data?.leadOffers) ? data.leadOffers : []).filter(offer => offer?.leadId === lead?.id && offer.round === lead?.round);
  for (const offer of offers) {
    if (!offer.outcome && validTimestamp(offer.expiresAt) !== null && validTimestamp(offer.expiresAt) <= now) {
      offer.outcome = 'expired';
      offer.respondedAt = new Date(now).toISOString();
    }
  }
  if (lead?.status === 'accepted' || lead?.status === 'expired' || lead?.status === 'closed') return { status: lead.status, offers: [] };
  if (offers.some(offer => !offer.outcome)) return { status: lead.status, offers: [] };
  const safeConfig = validConfig(config);
  if ((Number(lead?.round) || 0) >= safeConfig.maximumRounds) {
    lead.status = 'expired';
    return { status: lead.status, offers: [] };
  }
  return startLeadOfferRound(data, lead, now, safeConfig);
}

function respondToLeadOffer(data, installerId, offerId, decision, now, config = DEFAULT_LEAD_ROUTING_CONFIG) {
  if (!['accept', 'decline'].includes(decision)) return { error: 'invalid_decision' };
  const offer = (Array.isArray(data?.leadOffers) ? data.leadOffers : []).find(item => item?.id === offerId && item.installerId === installerId);
  if (!offer) return { error: 'not_found' };
  const lead = (Array.isArray(data?.leads) ? data.leads : []).find(item => item?.id === offer.leadId);
  if (!lead) return { error: 'not_found' };
  expireLeadOfferRound(data, lead, now, config);
  if (lead.status === 'accepted') return { error: 'already_accepted' };
  if (offer.outcome || lead.status !== 'offered') return { error: 'offer_expired' };
  offer.outcome = decision === 'accept' ? 'accepted' : 'declined';
  offer.respondedAt = new Date(now).toISOString();
  if (decision === 'accept') {
    lead.status = 'accepted';
    lead.acceptedInstallerId = installerId;
    lead.acceptedAt = offer.respondedAt;
    for (const other of data.leadOffers) if (other.leadId === lead.id && !other.outcome) {
      other.outcome = 'expired';
      other.respondedAt = offer.respondedAt;
    }
    return { status: 'accepted', lead, offer };
  }
  const nextRound = expireLeadOfferRound(data, lead, now, config);
  return { status: lead.status, lead, offer, nextRound };
}

function markAcceptedLeadQuote(data, leadId, projectId, quoteRevision, acceptedAt) {
  if (!data || !Array.isArray(data.leads) || !Number.isSafeInteger(quoteRevision) || quoteRevision < 1) return false;
  const lead = data.leads.find(item => item?.id === leadId && item.status === 'accepted' && item.projectId === projectId);
  if (!lead || lead.feeEligibleAt) return false;
  const at = validTimestamp(acceptedAt);
  if (at === null) return false;
  lead.feeEligibleAt = new Date(at).toISOString();
  lead.acceptedQuoteRevision = quoteRevision;
  return true;
}

function publicLeadOffer(offer, lead) {
  if (!offer || !lead) return null;
  const source = lead.summary && typeof lead.summary === 'object' && !Array.isArray(lead.summary) ? lead.summary : {};
  const ranges = {};
  for (const key of ['inverterKva', 'batteryKwh', 'arrayKwp']) {
    const range = source.ranges?.[key];
    if (!range || typeof range !== 'object' || Array.isArray(range)) continue;
    const minimum = Number(range.minimum), roundedEstimate = Number(range.roundedEstimate);
    if (Number.isFinite(minimum) && minimum >= 0 && Number.isFinite(roundedEstimate) && roundedEstimate >= 0) {
      ranges[key] = { minimum, roundedEstimate };
    }
  }
  const summary = {};
  for (const key of ['dailyEnergyKwh', 'peakLoadKw', 'backupHours']) {
    const value = Number(source[key]);
    if (Number.isFinite(value) && value >= 0) summary[key] = value;
  }
  summary.ranges = ranges;
  return {
    id: offer.id,
    city: String(lead.city || '').replace(/[\u0000-\u001f\u007f]/g, '').slice(0, 120),
    stateCode: String(lead.stateCode || '').replace(/[^A-Z]/gi, '').slice(0, 3),
    summary,
    offerExpiresAt: offer.expiresAt,
    round: offer.round
  };
}

module.exports = {
  DEFAULT_LEAD_ROUTING_CONFIG,
  validConfig,
  normalizeLocation,
  installerMedianResponseMs,
  activeLeadInstallers,
  startLeadOfferRound,
  expireLeadOfferRound,
  respondToLeadOffer,
  markAcceptedLeadQuote,
  publicLeadOffer
};
