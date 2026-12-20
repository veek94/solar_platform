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
  const photos = [];
  const seenPhotoIds = new Set();
  for (const project of installer.workspace?.projects || []) {
    for (const entry of project?.journal || []) {
      for (const photo of entry?.photos || []) {
        const id = String(photo?.id || '').toLowerCase();
        if (photo?.public !== true || !/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/.test(id) || seenPhotoIds.has(id)) continue;
        seenPhotoIds.add(id);
        photos.push({ id, createdAt: Number.isFinite(Date.parse(entry?.createdAt || '')) ? Date.parse(entry.createdAt) : 0 });
      }
    }
  }
  photos.sort((a, b) => b.createdAt - a.createdAt);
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
    ratingCount: enoughRatings ? visibleRatings.length : null,
    photos: photos.slice(0, 12).map(photo => ({
      url: `/api/public/installers/${slug}/photos/${photo.id}`
    }))
  };
}

module.exports = { publicInstallerProfile };
