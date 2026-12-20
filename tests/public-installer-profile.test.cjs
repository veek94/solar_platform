'use strict';

const assert = require('node:assert/strict');
const test = require('node:test');
const { publicInstallerProfile } = require('../server/public-installer-profile');

const installer = {
  id: 'installer-1',
  name: 'Victor Alamu',
  slug: 'voal-technology-abc123',
  showPublicProfile: true,
  verifiedAt: '2026-12-20T02:00:00.000Z',
  email: 'private@example.test',
  businessProfile: {
    businessName: 'VOAL Technology Ltd', city: 'Ikeja', stateCode: 'LAGOS',
    phone: '+2348012345678', address: 'Private street address', registrationNumber: 'RC-12345'
  },
  workspace: { projects: [
    { id: 'p1', status: 'Completed' }, { id: 'p2', status: 'Commissioned' },
    { id: 'p3', status: 'Installation in progress' }
  ] }
};

test('public profile is explicit opt-in and contains only approved public summary fields', () => {
  const profile = publicInstallerProfile(installer);
  assert.deepEqual(profile, {
    slug: 'voal-technology-abc123', businessName: 'VOAL Technology Ltd', city: 'Ikeja', state: 'LAGOS',
    verified: true, completedJobs: 2, averageRating: null, ratingCount: null
  });
  for (const privateField of ['email', 'phone', 'address', 'registrationNumber', 'workspace']) {
    assert.equal(Object.hasOwn(profile, privateField), false);
  }
  assert.equal(publicInstallerProfile({ ...installer, showPublicProfile: false }), null);
  assert.equal(publicInstallerProfile({ ...installer, slug: '../unsafe' }), null);
});

test('public profile withholds ratings until three eligible project ratings exist', () => {
  const ratedInstaller = { ...installer, workspace: { projects: [...installer.workspace.projects, { id: 'p4', status: 'Commissioned' }] } };
  const ratings = [
    { installerId: 'installer-1', projectId: 'p1', stars: 5 },
    { installerId: 'installer-1', projectId: 'p2', stars: 3 },
    { installerId: 'installer-1', projectId: 'p4', stars: 4 },
    { installerId: 'installer-1', projectId: 'p1', stars: 1 },
    { installerId: 'installer-1', projectId: 'p3', stars: 5 },
    { installerId: 'other-installer', projectId: 'p5', stars: 1 },
    { installerId: 'installer-1', projectId: 'p6', stars: 6 }
  ];
  const profile = publicInstallerProfile(ratedInstaller, ratings);
  assert.equal(profile.averageRating, 4);
  assert.equal(profile.ratingCount, 3);
  assert.equal(publicInstallerProfile(ratedInstaller, ratings.slice(0, 2)).averageRating, null);
});
