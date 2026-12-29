const assert = require('node:assert/strict');
const test = require('node:test');
const { foundingSlotsRemaining, publicBusinessOrNull, validateProofEntries, validatePublicBusiness, validatePublicEvent, verifiedProofEntries } = require('../server/landing-config');

test('public proof displays only entries with both verification and permission', () => {
  const entries = [
    { displayName: 'Installer A', role: 'Solar installer', statement: 'A verified statement.', verified: true, permission: true },
    { displayName: 'Installer B', role: 'Solar installer', statement: 'Not independently verified.', verified: false, permission: true },
    { displayName: 'Installer C', role: 'Solar installer', statement: 'No publication permission.', verified: true, permission: false }
  ];
  assert.equal(validateProofEntries(entries).length, 3);
  assert.deepEqual(verifiedProofEntries(entries).map(item => item.displayName), ['Installer A']);
  assert.deepEqual(verifiedProofEntries([]), []);
  assert.throws(() => validateProofEntries([{ displayName: 'Bad', statement: 'Missing flags.' }]), /booleans/);
});

test('public business details require complete registered details and valid contact channels', () => {
  const details = {
    registeredName: 'Sunwise Example Ltd', registrationNumber: 'RC123456', businessAddress: 'Lagos, Nigeria',
    contactEmail: 'hello@example.test', whatsappE164: '+2348012345678',
    privacyUrl: 'https://example.test/privacy', termsUrl: 'https://example.test/terms'
  };
  assert.deepEqual(validatePublicBusiness(details), details);
  assert.equal(publicBusinessOrNull(null), null);
  assert.equal(publicBusinessOrNull({ registeredName: 'Incomplete' }), null);
  assert.throws(() => validatePublicBusiness({ ...details, whatsappE164: '08012345678' }), /E\.164/);
  assert.throws(() => validatePublicBusiness({ ...details, termsUrl: 'javascript:alert(1)' }), /HTTPS/);
});

test('founding slots never go below zero and public events reject personal data', () => {
  assert.equal(foundingSlotsRemaining(10, [{ plan: 'founding' }, { plan: 'free' }]), 9);
  assert.equal(foundingSlotsRemaining(1, [{ plan: 'founding' }, { plan: 'founding' }]), 0);
  assert.equal(validatePublicEvent({ name: 'landing_view' }), 'landing_view');
  assert.throws(() => validatePublicEvent({ name: 'landing_view', email: 'person@example.test' }), /personal or customer data/);
  assert.throws(() => validatePublicEvent({ name: 'unknown_event' }), /Unknown public event/);
});
