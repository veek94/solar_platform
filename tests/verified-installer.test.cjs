'use strict';

const assert = require('node:assert/strict');
const test = require('node:test');
const {
  completedProjectCount,
  installerVerificationEvidence,
  isVerifiedInstaller,
  refreshVerifiedInstallers
} = require('../server/verified-installer');

function verifiedCandidate() {
  return {
    name: 'Example Installer',
    email: 'installer@example.test',
    businessProfile: {
      businessName: 'Example Solar Ltd',
      registrationNumber: 'RC-12345',
      phone: '+2348012345678'
    },
    contactVerification: {
      email: { address: 'installer@example.test', verifiedAt: '2026-12-01T09:00:00.000Z' },
      phone: { number: '+2348012345678', verifiedAt: '2026-12-01T09:05:00.000Z' }
    },
    workspace: {
      projects: [{ id: 'p1', status: 'Completed' }]
    }
  };
}

test('verified installer rule requires registration, verified matching contacts, and a completed job', () => {
  const installer = verifiedCandidate();
  assert.deepEqual(installerVerificationEvidence(installer), {
    registrationNumber: 'RC-12345', emailVerified: true, phoneVerified: true, completedJobs: 1
  });
  assert.equal(isVerifiedInstaller(installer), true);

  const missingRegistration = verifiedCandidate();
  delete missingRegistration.businessProfile.registrationNumber;
  assert.equal(isVerifiedInstaller(missingRegistration), false);

  const wrongEmail = verifiedCandidate();
  wrongEmail.contactVerification.email.address = 'old@example.test';
  assert.equal(isVerifiedInstaller(wrongEmail), false);

  const wrongPhone = verifiedCandidate();
  wrongPhone.contactVerification.phone.number = '+2348012345000';
  assert.equal(isVerifiedInstaller(wrongPhone), false);

  const noCompletedJob = verifiedCandidate();
  noCompletedJob.workspace.projects[0].status = 'Installation in progress';
  assert.equal(isVerifiedInstaller(noCompletedJob), false);
});

test('completed job count recognizes commissioned projects and completed stages once per project', () => {
  assert.equal(completedProjectCount({ workspace: { projects: [
    { id: 'p1', status: 'Commissioned' },
    { id: 'p1', status: 'Completed' },
    { id: 'p2', installationProgress: { stage: 'Completed' } },
    { id: 'p3', status: 'Installation in progress' }
  ] } }), 2);
});

test('nightly refresh sets and clears verified_at without consulting KYC documents', () => {
  const eligible = verifiedCandidate();
  eligible.kyc = { status: 'Not verified' };
  const ineligible = { ...verifiedCandidate(), verifiedAt: '2026-12-01T00:00:00.000Z' };
  delete ineligible.businessProfile.registrationNumber;

  assert.equal(refreshVerifiedInstallers([eligible, ineligible], '2026-12-20T02:00:00.000Z'), 2);
  assert.equal(eligible.verifiedAt, '2026-12-20T02:00:00.000Z');
  assert.equal(ineligible.verifiedAt, null);
  assert.equal(refreshVerifiedInstallers([eligible, ineligible], '2026-12-21T02:00:00.000Z'), 0);
  assert.equal(eligible.verifiedAt, '2026-12-20T02:00:00.000Z');
});
