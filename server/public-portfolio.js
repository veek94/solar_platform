'use strict';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const SLUG = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;

function completed(project) {
  const status = String(project?.status || '').trim().toLowerCase();
  const stage = String(project?.installationProgress?.stage || '').trim().toLowerCase();
  return ['completed', 'commissioned'].includes(status) || stage === 'completed';
}

function completionDate(project) {
  const entry = (Array.isArray(project.journal) ? project.journal : []).filter(item => item.stage === 'completed')
    .sort((a, b) => String(b.createdAt || '').localeCompare(String(a.createdAt || '')))[0];
  return safeDate(project.completedAt || entry?.createdAt);
}

function safeDate(value) {
  const time = Date.parse(value || '');
  return Number.isFinite(time) ? new Date(time).toISOString().slice(0, 10) : null;
}

function safePlace(value, limit) {
  return String(value || '').replace(/[\u0000-\u001f\u007f]/g, '').trim().slice(0, limit);
}

function portfolioSettings(installer, origin) {
  const saved = installer?.publicPortfolio && typeof installer.publicPortfolio === 'object' ? installer.publicPortfolio : {};
  const selectedProjects = new Set(Array.isArray(saved.projectIds) ? saved.projectIds : []);
  const selectedEntries = new Set(Array.isArray(saved.entryIds) ? saved.entryIds : []);
  const selectedPhotos = new Set(Array.isArray(saved.photoIds) ? saved.photoIds : []);
  const projects = (installer?.workspace?.projects || []).filter(completed).map((project, index) => ({
    id: String(project.id || ''),
    label: safePlace(project.name, 120) || `Completed project ${index + 1}`,
    publicTitle: safePlace(saved.projectDetails?.[project.id]?.title, 100),
    publicSummary: safePlace(saved.projectDetails?.[project.id]?.summary, 350),
    location: [safePlace(project.city, 80), safePlace(project.state, 80)].filter(Boolean).join(', '),
    completedAt: completionDate(project),
    selected: selectedProjects.has(project.id),
    entries: (Array.isArray(project.journal) ? project.journal : []).map(entry => ({
      id: String(entry.id || ''),
      stage: safePlace(entry.stage, 60) || 'Project update',
      date: safeDate(entry.createdAt),
      selected: entry.includeInPortfolio === true && selectedEntries.has(entry.id),
      eligible: entry.includeInPortfolio === true,
      photos: (Array.isArray(entry.photos) ? entry.photos : []).filter(photo => UUID.test(String(photo.id || ''))).map(photo => ({
        id: String(photo.id).toLowerCase(),
        selected: photo.public === true && selectedPhotos.has(String(photo.id).toLowerCase()),
        eligible: photo.public === true
      }))
    }))
  }));
  return {
    published: saved.published === true,
    showLocation: saved.showLocation === true,
    url: saved.published === true && SLUG.test(String(saved.slug || '')) ? `${origin}/portfolio/${saved.slug}` : null,
    projects,
    manualProjects: (installer.manualPortfolioProjects || []).map(item => ({
      id: item.id, title: safePlace(item.title, 100), summary: safePlace(item.summary, 350),
      location: safePlace(item.location, 80), selected: (saved.manualIds || []).includes(item.id),
      photos: (item.photos || []).map(photo => ({ id: photo.id }))
    }))
  };
}

function publicPortfolio(installer) {
  const saved = installer?.publicPortfolio;
  const slug = String(saved?.slug || '');
  if (!saved || saved.published !== true || saved.permissionConfirmedAt == null || !SLUG.test(slug)) return null;
  const selectedProjects = new Set(Array.isArray(saved.projectIds) ? saved.projectIds : []);
  const selectedEntries = new Set(Array.isArray(saved.entryIds) ? saved.entryIds : []);
  const selectedPhotos = new Set(Array.isArray(saved.photoIds) ? saved.photoIds : []);
  const projects = [];
  for (const project of installer.workspace?.projects || []) {
    if (!selectedProjects.has(project?.id) || !completed(project)) continue;
    const updates = [];
    for (const entry of Array.isArray(project.journal) ? project.journal : []) {
      if (entry?.includeInPortfolio !== true || !selectedEntries.has(entry.id)) continue;
      const photos = (Array.isArray(entry.photos) ? entry.photos : [])
        .filter(photo => photo?.public === true && selectedPhotos.has(String(photo.id || '').toLowerCase()) && UUID.test(String(photo.id || '')))
        .map(photo => ({ url: `/api/public/portfolios/${slug}/photos/${String(photo.id).toLowerCase()}` }));
      updates.push({ stage: safePlace(entry.stage, 60) || 'Project update', date: safeDate(entry.createdAt), photos });
    }
    const location = [safePlace(project.city, 80), safePlace(project.state, 80)].filter(Boolean).join(', ');
    projects.push({
      title: safePlace(saved.projectDetails?.[project.id]?.title, 100) || 'Completed solar installation',
      summary: safePlace(saved.projectDetails?.[project.id]?.summary, 350),
      location: saved.showLocation === true ? location : '',
      completedAt: completionDate(project),
      updates
    });
  }
  const profile = installer.businessProfile || {};
  for (const item of installer.manualPortfolioProjects || []) {
    if (!(saved.manualIds || []).includes(item.id)) continue;
    const photos = (item.photos || []).map(photo => ({ url: `/api/public/portfolios/${slug}/photos/${photo.id}` }));
    projects.push({ title: safePlace(item.title, 100), summary: safePlace(item.summary, 350),
      location: saved.showLocation === true ? safePlace(item.location, 80) : '', completedAt: null,
      updates: photos.length ? [{ stage: 'Installation photos', date: null, photos }] : [] });
  }
  return {
    slug,
    businessName: safePlace(profile.businessName || installer.name || 'Solar installer', 120),
    city: safePlace(profile.city, 80),
    state: safePlace(profile.stateCode, 40),
    projects
  };
}

module.exports = { completed, portfolioSettings, publicPortfolio };
