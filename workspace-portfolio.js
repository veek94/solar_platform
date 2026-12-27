(() => {
  'use strict';
  const escape = value => String(value ?? '').replace(/[&<>"']/g, character => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[character]);

  async function openPortfolioManager() {
    showModal('Your public project portfolio', 'Choose completed projects, approved journal updates and photos to share with prospective customers.', '<p class="muted" role="status">Loading completed projects…</p>', '<button type="button" class="button-quiet" data-action="close-modal">Close</button>', true);
    const modal = document.querySelector('#modal-root .modal');
    const body = modal?.querySelector('.modal-body');
    if (!body) return;
    try {
      const response = await fetch('/api/account/public-portfolio', { credentials: 'same-origin', cache: 'no-store' });
      const data = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(data.error || 'Could not load completed projects.');
      if (!modal.isConnected) return;
      const projectCards = data.projects.map(project => `<article class="portfolio-project-option" data-project-id="${escape(project.id)}">
        <label class="portfolio-project-choice"><input type="checkbox" name="projectId" value="${escape(project.id)}" ${project.selected ? 'checked' : ''}><span><strong>${escape(project.label)}</strong><small>${project.location ? escape(project.location) + ' · ' : ''}${project.completedAt ? 'Completed ' + escape(project.completedAt) : 'Completion date not recorded'}</small></span></label>
        <div class="portfolio-public-details"><label>Public project title<input name="publicTitle" maxlength="100" placeholder="e.g. Home solar installation" value="${escape(project.publicTitle)}"></label><label>Public description<textarea name="publicSummary" maxlength="350" placeholder="Describe the installation without customer details">${escape(project.publicSummary)}</textarea></label></div>
        <div class="portfolio-update-choices">${project.entries.length ? project.entries.map(entry => `<div class="portfolio-update-choice"><label><input type="checkbox" name="entryId" value="${escape(entry.id)}" ${entry.selected ? 'checked' : ''} ${entry.eligible ? '' : 'disabled'}><span>${escape(entry.stage)}${entry.date ? ' · ' + escape(entry.date) : ''}</span></label>${entry.photos.length ? `<div class="portfolio-photo-choices">${entry.photos.map((photo, index) => `<label><input type="checkbox" name="photoId" value="${escape(photo.id)}" ${photo.selected ? 'checked' : ''} ${photo.eligible && entry.eligible ? '' : 'disabled'}><span>Share photo ${index + 1}${photo.eligible ? '' : ' (not approved in journal)'}</span></label>`).join('')}</div>` : ''}${entry.eligible ? '' : '<small>Mark this update for the portfolio from the project journal first.</small>'}</div>`).join('') : '<p class="muted">No journal updates yet. Add progress photos and updates from this project’s Journal tab.</p>'}</div>
      </article>`).join('');
      body.innerHTML = `<form id="public-portfolio-form" data-saved-published="${data.published ? 'true' : 'false'}">
        ${data.projects.length ? `<label class="portfolio-publish-toggle"><input type="checkbox" name="published" ${data.published ? 'checked' : ''}><span><strong>Publish my portfolio</strong><small>Visitors with the link can view only the projects and journal content selected here.</small></span></label>
          <label class="portfolio-publish-toggle"><input type="checkbox" name="showLocation" ${data.showLocation ? 'checked' : ''}><span><strong>Show city and state</strong><small>Exact street addresses are never included.</small></span></label>
          <div class="portfolio-project-list">${projectCards}</div>
          <button type="button" class="button-secondary" data-action="preview-public-portfolio">Preview selected projects</button><div class="portfolio-preview" hidden></div>
          <label class="portfolio-consent"><input type="checkbox" name="permissionConfirmed"><span>I have permission to share the selected project details and photos publicly. I have checked the selected photos for customer names, faces, exact addresses, and other private details.</span></label>
          <p class="portfolio-privacy-help">Customer names and contacts, exact addresses, private journal notes, quotes, invoices, payments, and account details are excluded.</p>
          <p class="portfolio-form-status" role="status" aria-live="polite"></p>
          ${data.url ? `<p class="portfolio-share-link">Current link: <a href="${escape(data.url)}" target="_blank" rel="noopener noreferrer">${escape(data.url)}</a></p>` : ''}`
          : '<div class="portfolio-empty"><strong>No completed projects yet</strong><p>When a project is marked completed, you can select it here and share approved progress details from its journal.</p></div>'}
      </form>`;
      body.querySelectorAll('.portfolio-project-option').forEach(card => {
        card.querySelectorAll('[name="photoId"]').forEach(input => {
          const image = document.createElement('img');
          image.src = `/api/projects/${encodeURIComponent(card.dataset.projectId)}/journal-media/${encodeURIComponent(input.value)}`;
          image.alt = '';
          image.loading = 'lazy';
          input.closest('label').append(image);
        });
      });
      const footer = modal.querySelector('.modal-foot');
      if (footer) footer.innerHTML = data.projects.length
        ? `<button type="button" class="button-quiet" data-action="close-modal">Cancel</button>${data.url ? `<button type="button" class="button-secondary" data-action="copy-portfolio-url" data-url="${escape(data.url)}">Copy link</button>${navigator.share ? `<button type="button" class="button-secondary" data-action="share-portfolio-url" data-url="${escape(data.url)}">Share</button>` : ''}<button type="button" class="button-quiet" data-action="revoke-portfolio-link">Revoke link</button>` : ''}<button type="submit" class="button-primary" form="public-portfolio-form">Save portfolio</button>`
        : `${data.url ? '<button type="button" class="button-quiet" data-action="revoke-portfolio-link">Revoke link</button>' : ''}<button type="button" class="button-quiet" data-action="close-modal">Close</button>`;
    } catch (error) {
      if (modal.isConnected) body.innerHTML = `<div class="portfolio-error" role="alert">${escape(error.message)}</div>`;
    }
  }

  window.SunwiseAppHandlers.extend('render', next => function (...args) {
    const result = next(...args);
    if (currentView === 'home' && activeInstaller && apiMode && !portalMode) {
      document.querySelector('#app-content .stats-grid')?.insertAdjacentHTML('beforebegin', '<section class="panel portfolio-launch-card"><div><span class="portfolio-kicker">FOR YOUR CUSTOMERS</span><h2>Share completed projects</h2><p>Build a public portfolio from selected project journal updates. Private project data stays in your workspace.</p></div><button type="button" class="button-secondary" data-action="manage-public-portfolio">Create or manage portfolio</button></section>');
    }
    return result;
  });

  document.addEventListener('click', async event => {
    const manage = event.target.closest('[data-action="manage-public-portfolio"]');
    if (manage) { await openPortfolioManager(); return; }
    const copy = event.target.closest('[data-action="copy-portfolio-url"]');
    if (copy) {
      try { await navigator.clipboard.writeText(copy.dataset.url); toast('Portfolio link copied.'); }
      catch { toast('Copy the portfolio link from the dialog.'); }
    }
    const share = event.target.closest('[data-action="share-portfolio-url"]');
    if (share) {
      try { await navigator.share({ title: 'Solar installation portfolio', url: share.dataset.url }); }
      catch (error) { if (error.name !== 'AbortError') toast('Use Copy link to share your portfolio.', true); }
    }
    const revoke = event.target.closest('[data-action="revoke-portfolio-link"]');
    if (revoke) {
      if (!window.confirm('Revoke this link? Visitors will no longer be able to open it. Publishing again creates a new link.')) return;
      revoke.disabled = true;
      try {
        const response = await fetch('/api/account/public-portfolio', { method: 'PUT', credentials: 'same-origin', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ published: false, permissionConfirmed: false, showLocation: false, projectIds: [], entryIds: [], photoIds: [], revokeLink: true }) });
        if (!response.ok) throw new Error((await response.json()).error || 'Could not revoke link.');
        toast('Portfolio link revoked.');
        await openPortfolioManager();
      } catch (error) { toast(error.message, true); revoke.disabled = false; }
    }
    const preview = event.target.closest('[data-action="preview-public-portfolio"]');
    if (preview) {
      const form = preview.closest('form'), panel = form.querySelector('.portfolio-preview');
      const cards = [...form.querySelectorAll('.portfolio-project-option')].filter(card => card.querySelector('[name="projectId"]').checked);
      panel.innerHTML = cards.length ? `<h3>Portfolio preview</h3>${cards.map(card => {
        const title = card.querySelector('[name="publicTitle"]').value.trim() || 'Completed solar installation';
        const summary = card.querySelector('[name="publicSummary"]').value.trim();
        const photos = [...card.querySelectorAll('[name="photoId"]:checked')].map(input => `<img alt="Selected project photo" loading="lazy" src="/api/projects/${encodeURIComponent(card.dataset.projectId)}/journal-media/${encodeURIComponent(input.value)}">`).join('');
        return `<article><strong>${escape(title)}</strong>${summary ? `<p>${escape(summary)}</p>` : ''}<div class="portfolio-preview-photos">${photos}</div></article>`;
      }).join('')}` : '<p>Select a completed project to preview it.</p>';
      panel.hidden = false;
      panel.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
    }
  });

  document.addEventListener('change', event => {
    const form = event.target.closest('#public-portfolio-form');
    if (!form) return;
    const card = event.target.closest('.portfolio-project-option');
    if (card && ['entryId', 'photoId'].includes(event.target.name) && event.target.checked) {
      card.querySelector('[name="projectId"]').checked = true;
      if (event.target.name === 'photoId') event.target.closest('.portfolio-update-choice').querySelector('[name="entryId"]').checked = true;
    }
    if (card && event.target.name === 'projectId' && !event.target.checked) {
      card.querySelectorAll('[name="entryId"], [name="photoId"]').forEach(input => { input.checked = false; });
    }
    if (event.target.name === 'entryId' && !event.target.checked) {
      event.target.closest('.portfolio-update-choice').querySelectorAll('[name="photoId"]').forEach(input => { input.checked = false; });
    }
    const preview = form.querySelector('.portfolio-preview');
    if (preview) preview.hidden = true;
  });

  document.addEventListener('submit', async event => {
    const form = event.target;
    if (form.id !== 'public-portfolio-form') return;
    event.preventDefault();
    const status = form.querySelector('.portfolio-form-status');
    const published = form.elements.published.checked;
    const projectIds = [...form.querySelectorAll('input[name="projectId"]:checked')].map(input => input.value);
    const entryIds = [...form.querySelectorAll('input[name="entryId"]:checked')].map(input => input.value);
    const photoIds = [...form.querySelectorAll('input[name="photoId"]:checked')].map(input => input.value);
    const projectDetails = Object.fromEntries([...form.querySelectorAll('.portfolio-project-option')].map(card => [card.querySelector('[name="projectId"]').value, { title: card.querySelector('[name="publicTitle"]').value, summary: card.querySelector('[name="publicSummary"]').value }]).filter(([id]) => projectIds.includes(id)));
    const permissionConfirmed = form.elements.permissionConfirmed.checked;
    if (published && (!projectIds.length || !permissionConfirmed)) {
      status.textContent = projectIds.length ? 'Confirm you have permission to share the selected project details and photos.' : 'Select at least one completed project to publish.';
      return;
    }
    status.textContent = 'Saving portfolio…';
    const submit = form.closest('.modal')?.querySelector('button[type="submit"][form="public-portfolio-form"]');
    if (submit) submit.disabled = true;
    try {
      const response = await fetch('/api/account/public-portfolio', { method: 'PUT', credentials: 'same-origin', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ published, permissionConfirmed, showLocation: form.elements.showLocation.checked, projectIds, entryIds, photoIds, projectDetails }) });
      const result = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(result.error || 'Could not save the portfolio.');
      status.textContent = result.published ? 'Your portfolio is published.' : 'Your portfolio is unpublished. The old link is no longer available.';
      await openPortfolioManager();
    } catch (error) { status.textContent = error.message; }
    finally { if (submit?.isConnected) submit.disabled = false; }
  });
})();
