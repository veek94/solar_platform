'use strict';

(() => {
  const root = document.getElementById('public-portfolio');
  const slug = location.pathname.match(/^\/portfolio\/([a-z0-9]+(?:-[a-z0-9]+)*)$/)?.[1];
  if (!root || !slug) return;
  const make = (tag, className, text) => { const node = document.createElement(tag); if (className) node.className = className; if (text !== undefined) node.textContent = text; return node; };
  function render(data) {
    root.replaceChildren();
    root.append(make('span', 'public-portfolio-eyebrow', 'Installer project portfolio'));
    root.append(make('h1', '', data.businessName));
    const place = [data.city, data.state].filter(Boolean).join(', ');
    if (place) root.append(make('p', 'public-portfolio-location', place));
    const projects = Array.isArray(data.projects) ? data.projects : [];
    if (!projects.length) {
      root.append(make('p', 'public-portfolio-empty', 'No completed projects are currently shared.'));
      return;
    }
    const list = make('div', 'public-portfolio-projects');
    projects.forEach((project, index) => {
      const card = make('article', 'public-portfolio-project');
      card.append(make('span', 'public-portfolio-number', `PROJECT ${String(index + 1).padStart(2, '0')}`));
      card.append(make('h2', '', project.title || 'Completed solar installation'));
      if (project.summary) card.append(make('p', 'public-portfolio-summary', project.summary));
      const info = [project.location, project.completedAt ? `Completed ${project.completedAt}` : ''].filter(Boolean).join(' · ');
      if (info) card.append(make('p', 'public-portfolio-meta', info));
      const updates = Array.isArray(project.updates) ? project.updates : [];
      for (const update of updates) {
        const section = make('section', 'public-portfolio-update');
        section.append(make('h3', '', update.stage || 'Project update'));
        if (update.date) section.append(make('time', '', update.date));
        const photos = Array.isArray(update.photos) ? update.photos.filter(photo => typeof photo?.url === 'string'
          && photo.url.startsWith(`/api/public/portfolios/${encodeURIComponent(slug)}/photos/`)) : [];
        if (photos.length) {
          const gallery = make('div', 'public-portfolio-gallery');
          photos.forEach((photo, photoIndex) => {
            const image = make('img');
            image.src = photo.url;
            image.alt = `Shared installation photo ${photoIndex + 1}`;
            image.loading = 'lazy';
            gallery.append(image);
          });
          section.append(gallery);
        }
        card.append(section);
      }
      list.append(card);
    });
    root.append(list);
    root.append(make('p', 'public-portfolio-footer', 'Shared by this solar installer with Sunwise.'));
  }
  fetch(`/api/public/portfolios/${encodeURIComponent(slug)}`, { credentials: 'omit', cache: 'no-store' })
    .then(async response => { const body = await response.json().catch(() => ({})); if (!response.ok) throw new Error(body.error || 'This portfolio is unavailable.'); render(body); })
    .catch(error => { root.replaceChildren(make('h1', '', 'Portfolio unavailable'), make('p', 'public-portfolio-empty', error.message)); });
})();
