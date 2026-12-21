const assert = require('node:assert/strict');
const test = require('node:test');
const { createProductEvent } = require('../server/product-metrics');
const {
  DEFAULT_LEAD_ROUTING_CONFIG,
  activeLeadInstallers,
  installerMedianResponseMs,
  startLeadOfferRound,
  expireLeadOfferRound,
  respondToLeadOffer,
  markAcceptedLeadQuote,
  publicLeadOffer,
  validConfig
} = require('../server/lead-routing');

const NOW = Date.parse('2026-12-22T12:00:00.000Z');
const LEAD = { id: 'lead-one', city: 'Lagos', stateCode: 'LAGOS', summary: { dailyEnergyKwh: 4.1 } };

function installer(index, { verified = true, city = 'Lagos', stateCode = 'LAGOS', responseMinutes = 60, rating = null, recentQuote = true } = {}) {
  const id = `installer-${String(index).padStart(2, '0')}`;
  const messages = responseMinutes === null ? [] : [
    { from: 'Customer', createdAt: new Date(NOW - responseMinutes * 60_000).toISOString() },
    { from: 'Installer', createdAt: new Date(NOW).toISOString() }
  ];
  return {
    id,
    verifiedAt: verified ? new Date(NOW - 2 * 86_400_000).toISOString() : null,
    businessProfile: { city, stateCode },
    workspace: { projects: [{ id: `project-${id}`, status: 'Completed', customerMessages: messages }] },
    rating
  };
}

function dataWithInstallers(installers) {
  const events = installers.filter(item => item.recentQuote !== false).map(item => createProductEvent(
    'quote_sent', new Date(NOW - 86_400_000).toISOString(), { installerId: item.id, projectId: `project-${item.id}` }
  ));
  return { installers, events, ratings: installers.filter(item => item.rating).map(item => ({
    installerId: item.id, projectId: `project-${item.id}`, stars: item.rating
  })), leads: [], leadOffers: [] };
}

test('lead candidates require verified identity, exact city/state, and a sent quote in the active window', () => {
  const installers = Array.from({ length: 10 }, (_, index) => installer(index + 1));
  installers.push(installer(11, { verified: false }));
  installers.push(installer(12, { city: 'Abuja' }));
  const stale = installer(13);
  stale.recentQuote = false;
  installers.push(stale);
  const data = dataWithInstallers(installers);
  data.events = data.events.filter(event => event.installerKey !== createProductEvent('quote_sent', new Date(NOW).toISOString(), { installerId: 'installer-13' }).installerKey);
  assert.equal(activeLeadInstallers(data, LEAD, NOW).length, 10);
  assert.equal(activeLeadInstallers(data, { ...LEAD, stateCode: 'FCT' }, NOW).length, 0);
});

test('candidate ordering uses median response time, then eligible rating, then stable installer ID', () => {
  const first = installer(1, { responseMinutes: 20, rating: 2 });
  const second = installer(2, { responseMinutes: 20, rating: 5 });
  const third = installer(3, { responseMinutes: null, rating: 5 });
  const data = dataWithInstallers([first, second, third]);
  assert.equal(installerMedianResponseMs(first, NOW), 20 * 60_000);
  assert.deepEqual(activeLeadInstallers(data, LEAD, NOW).map(item => item.installerId), ['installer-02', 'installer-01', 'installer-03']);
});

test('fewer than ten active installers waitlists without issuing an offer', () => {
  const data = dataWithInstallers(Array.from({ length: 9 }, (_, index) => installer(index + 1)));
  const lead = { ...LEAD };
  const result = startLeadOfferRound(data, lead, NOW);
  assert.deepEqual(result, { status: 'waitlist', activeInstallerCount: 9, offers: [] });
  assert.equal(lead.status, 'waitlist');
  assert.equal(data.leadOffers.length, 0);
});

test('routing offers the first three and expires after 24 hours before offering the next three once', () => {
  const data = dataWithInstallers(Array.from({ length: 10 }, (_, index) => installer(index + 1, { responseMinutes: index + 1 })));
  const lead = { ...LEAD };
  data.leads.push(lead);
  const first = startLeadOfferRound(data, lead, NOW);
  assert.deepEqual(first.offers.map(offer => offer.installerId), ['installer-01', 'installer-02', 'installer-03']);
  assert.equal(Date.parse(first.offers[0].expiresAt) - NOW, 24 * 60 * 60 * 1000);
  const beforeExpiry = expireLeadOfferRound(data, lead, NOW + 24 * 60 * 60 * 1000 - 1);
  assert.equal(beforeExpiry.status, 'offered');
  assert.equal(beforeExpiry.offers.length, 0);
  const second = expireLeadOfferRound(data, lead, NOW + 24 * 60 * 60 * 1000);
  assert.deepEqual(second.offers.map(offer => offer.installerId), ['installer-04', 'installer-05', 'installer-06']);
  const expired = expireLeadOfferRound(data, lead, NOW + 2 * 24 * 60 * 60 * 1000);
  assert.equal(expired.status, 'expired');
  assert.equal(data.leadOffers.length, 6);
});

test('first accepted offer wins; a decline advances only after every offer in the round is answered', () => {
  const data = dataWithInstallers(Array.from({ length: 10 }, (_, index) => installer(index + 1, { responseMinutes: index + 1 })));
  const lead = { ...LEAD };
  data.leads.push(lead);
  startLeadOfferRound(data, lead, NOW);
  const [first, second, third] = data.leadOffers;
  let result = respondToLeadOffer(data, first.installerId, first.id, 'decline', NOW + 1);
  assert.equal(result.status, 'offered');
  assert.equal(result.nextRound.offers.length, 0);
  result = respondToLeadOffer(data, second.installerId, second.id, 'accept', NOW + 2);
  assert.equal(result.status, 'accepted');
  assert.equal(lead.acceptedInstallerId, second.installerId);
  assert.equal(respondToLeadOffer(data, third.installerId, third.id, 'accept', NOW + 3).error, 'already_accepted');
  assert.equal(markAcceptedLeadQuote(data, lead.id, 'project-lead-one', 1, new Date(NOW + 4).toISOString()), false);
  lead.projectId = 'project-lead-one';
  assert.equal(markAcceptedLeadQuote(data, lead.id, lead.projectId, 2, new Date(NOW + 4).toISOString()), true);
  assert.equal(markAcceptedLeadQuote(data, lead.id, lead.projectId, 2, new Date(NOW + 5).toISOString()), false);
  assert.equal(lead.acceptedQuoteRevision, 2);
  assert.equal(publicLeadOffer(second, lead).summary.dailyEnergyKwh, 4.1);
  assert.equal(Object.hasOwn(publicLeadOffer(second, lead), 'phone'), false);
});

test('owner checks, invalid decisions, and config bounds fail closed', () => {
  const data = dataWithInstallers(Array.from({ length: 10 }, (_, index) => installer(index + 1)));
  const lead = { ...LEAD };
  data.leads.push(lead);
  startLeadOfferRound(data, lead, NOW);
  const offer = data.leadOffers[0];
  assert.equal(respondToLeadOffer(data, 'another-installer', offer.id, 'accept', NOW).error, 'not_found');
  assert.equal(respondToLeadOffer(data, offer.installerId, offer.id, 'complete', NOW).error, 'invalid_decision');
  assert.throws(() => validConfig({ offerHours: 0 }), /positive safe integer/);
  assert.deepEqual(validConfig(), { ...DEFAULT_LEAD_ROUTING_CONFIG });
});

test('offer IDs are unique and all lead offers are bound to their lead and round', () => {
  const data = dataWithInstallers(Array.from({ length: 10 }, (_, index) => installer(index + 1)));
  const lead = { ...LEAD };
  startLeadOfferRound(data, lead, NOW);
  assert.equal(new Set(data.leadOffers.map(offer => offer.id)).size, data.leadOffers.length);
  assert.ok(data.leadOffers.every(offer => offer.leadId === lead.id && offer.round === 1
    && /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/.test(offer.id)));
});
