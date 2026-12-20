'use strict';

(() => {
  const container = document.getElementById('installer-profile');
  const slug = window.location.pathname.match(/^\/i\/([a-z0-9]+(?:-[a-z0-9]+)*)$/)?.[1];
  if (!container || !slug) return;

  function element(tag, className, text) {
    const node = document.createElement(tag);
    if (className) node.className = className;
    if (text !== undefined) node.textContent = text;
    return node;
  }

  function render(profile) {
    container.replaceChildren();
    container.append(element('span', 'public-installer-eyebrow', 'Installer profile'));
    container.append(element('h1', '', profile.businessName));
    container.append(element('p', 'public-installer-location', [profile.city, profile.state].filter(Boolean).join(', ')));
    container.append(element('span', `public-installer-badge${profile.verified ? '' : ' pending'}`, profile.verified ? 'Verified installer' : 'Installer profile'));

    const stats = element('div', 'public-installer-stats');
    const jobs = element('div', 'public-installer-stat');
    jobs.append(element('span', '', 'Completed installations'));
    jobs.append(element('strong', '', String(profile.completedJobs)));
    stats.append(jobs);
    if (profile.averageRating !== null && profile.ratingCount !== null) {
      const rating = element('div', 'public-installer-stat');
      rating.append(element('span', '', 'Customer rating'));
      rating.append(element('strong', '', `${profile.averageRating} / 5`));
      rating.append(element('span', '', `Based on ${profile.ratingCount} ratings`));
      stats.append(rating);
    }
    container.append(stats);
    const photos = Array.isArray(profile.photos) ? profile.photos : [];
    const validPhotos = photos.filter(photo => photo && typeof photo.url === 'string'
      && photo.url.startsWith(`/api/public/installers/${encodeURIComponent(profile.slug)}/photos/`));
    if (validPhotos.length) {
      const section = element('section', 'public-installer-photos');
      section.append(element('h2', '', 'Project photos'));
      const gallery = element('div', 'public-installer-photo-grid');
      for (const photo of validPhotos.slice(0, 12)) {
        const image = element('img');
        image.src = photo.url;
        image.alt = 'Installer project photo shared with permission';
        image.loading = 'lazy';
        gallery.append(image);
      }
      section.append(gallery);
      container.append(section);
    }
    container.append(element('p', 'public-installer-note', 'Installer contact details are shared directly by the installer.'));
  }

  fetch(`/api/public/installers/${encodeURIComponent(slug)}`, { credentials: 'omit', cache: 'no-store' })
    .then(async response => {
      const body = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(body.error || 'This installer profile is not available.');
      render(body);
    })
    .catch(error => {
      container.replaceChildren(element('h1', '', 'Profile unavailable'), element('p', 'public-installer-location', error.message));
    });
})();
