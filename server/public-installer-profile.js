'use strict';

const { completedProjectCount } = require('./verified-installer');

function publicInstallerProfile(installer, ratings = []) {
  if (!installer || installer.showPublicProfile !== true) return null;
  const slug = String(installer.slug || '').trim();
  if (!/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(slug)) return null;
  const profile = installer.businessProfile || {};
  const completedProjectIds = new Set((installer.workspace?.projects || [])
    .filter(project => ['completed', 'commissioned'].includes(String(project?.status || project?.installationProgress?.stage || '').trim().toLowerCase()))
    .map(project => project?.id).filter(Boolean));
  const oneRatingPerProject = new Map();
  if (Array.isArray(ratings)) for (const rating of ratings) {
    if (rating?.installerId !== installer.id || !completedProjectIds.has(rating.projectId)
      || !Number.isInteger(rating.stars) || rating.stars < 1 || rating.stars > 5
      || oneRatingPerProject.has(rating.projectId)) continue;
    oneRatingPerProject.set(rating.projectId, rating);
  }
  const visibleRatings = [...oneRatingPerProject.values()];
  const enoughRatings = visibleRatings.length >= 3;
  return {
    slug,
    businessName: String(profile.businessName || installer.name || 'Installer').trim().slice(0, 120),
    city: String(profile.city || '').trim().slice(0, 120),
    state: String(profile.stateCode || '').trim().slice(0, 20),
    verified: Boolean(installer.verifiedAt),
    completedJobs: completedProjectCount(installer),
    averageRating: enoughRatings
      ? Math.round(visibleRatings.reduce((sum, rating) => sum + rating.stars, 0) / visibleRatings.length * 10) / 10
      : null,
    ratingCount: enoughRatings ? visibleRatings.length : null
  };
}

module.exports = { publicInstallerProfile };
