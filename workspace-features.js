(() => {
  'use strict';
  const journalStages = [
    ['survey', 'Site survey'],
    ['equipment', 'Inventory purchased'],
    ['before-install', 'Before installation'],
    ['installing', 'Installation in progress'],
    ['completed', 'Project completed']
  ];
  let journalProject = '';
  let journalStage = 'survey';
  let journalFilter = 'all';
  let journalImageUrls = [];
  let journalPhotoObserver = null;
  let copilotMessages = [];
  let copilotSurveyDrafts = [];
  let copilotActions = [];
  let copilotProjectId = '';
  let pendingCopilotQuoteProposal = null;
  let pendingCopilotProfileProposal = null;
  let pendingCopilotInventoryProposal = null;
  let pendingCopilotInventoryChangeProposal = null;
  let pendingCopilotInventoryDeleteProposal = null;
  let pendingWhatsAppInvoiceProposal = null;
  let copilotConfigured = false;
  let copilotConsentAccepted = false;
  const el = (selector, root = document) => root.querySelector(selector);
  const safeText = value => String(value || '');

  function ensureCopilotLauncher() {
    if (portalMode || !activeInstaller || document.querySelector('.sunwise-copilot-launcher')) return;
    document.body.insertAdjacentHTML('beforeend', '<button class="sunwise-copilot-launcher" type="button" data-action="open-sunwise-copilot" aria-label="Open Sunwise AI copilot"><span aria-hidden="true">✦</span> Ask Sunwise</button>');
  }
  const launcherCheck = setInterval(() => {
    ensureCopilotLauncher();
    if (activeInstaller || portalMode) clearInterval(launcherCheck);
  }, 500);

  function journalEntryMarkup(project, entry) {
    const stage = journalStages.find(item => item[0] === entry.stage)?.[1] || 'Project update';
    const date = Number.isFinite(Date.parse(entry.createdAt || '')) ? new Date(entry.createdAt).toLocaleString() : 'Date not recorded';
    const photos = (entry.photos || []).map(photo => `<figure class="journal-photo-item"><a class="journal-photo-link" href="/api/projects/${encodeURIComponent(project.id)}/journal-media/${encodeURIComponent(photo.id)}" target="_blank" rel="noopener" aria-label="Open project photo: ${esc(photo.name || stage)}"><img data-journal-photo="${esc(photo.id)}" alt="${esc(photo.name || stage)}" loading="lazy"></a><label class="journal-public-photo-toggle"><input type="checkbox" data-action="journal-public-photo-toggle" data-entry-id="${esc(entry.id)}" data-photo-id="${esc(photo.id)}" ${photo.public === true ? 'checked' : ''}><span>Show on public profile</span></label></figure>`).join('');
    const publicPhotoCount = (entry.photos || []).filter(photo => photo.public === true).length;
    const privacyNote = publicPhotoCount
      ? 'Selected photos appear on your public installer profile while profile visibility is enabled.'
      : 'Photos are private to this installer workspace and are not shown on your public profile.';
    return `<article class="journal-entry"><div class="journal-entry-head"><div><span class="journal-stage-tag">${esc(stage)}</span><time>${esc(date)}</time></div><label class="journal-portfolio-toggle"><input type="checkbox" data-action="journal-portfolio-toggle" data-entry-id="${esc(entry.id)}" ${entry.includeInPortfolio ? 'checked' : ''}><span>Include in private portfolio</span></label></div><p class="journal-note">${esc(entry.note)}</p>${photos ? `<div class="journal-photos">${photos}</div>` : ''}<small class="journal-privacy">${privacyNote} Photo contents may show private details; publish only with the customer's permission.</small></article>`;
  }
  function journalBody(project) {
    project.journal = Array.isArray(project.journal) ? project.journal : [];
    const byStage = stage => project.journal.some(entry => entry.stage === stage && (entry.photos || []).length > 0);
    const entries = project.journal.filter(entry => journalFilter === 'all' || (journalFilter === 'portfolio' && entry.includeInPortfolio));
    const ordered = [...entries].sort((a, b) => String(b.createdAt || '').localeCompare(String(a.createdAt || '')));
    return `<div class="project-detail-top"><div><h2>${esc(project.name)}</h2><p>${esc(project.customer)} · ${esc(project.city)}, ${esc(project.state)}</p></div><div>${pill(project.status)}</div></div><div class="detail-tabs"><button class="detail-tab" data-action="detail-tab" data-tab="overview">Overview</button><button class="detail-tab" data-action="detail-tab" data-tab="survey">Site survey</button><button class="detail-tab" data-action="detail-tab" data-tab="quote">Quotation</button><button class="detail-tab active" data-action="detail-tab" data-tab="journal">Journal &amp; portfolio</button></div><section class="journal-intro"><div><h3>Project journal</h3><p>Build a dated record of the work. Add a photo and a short note at each stage.</p></div><p class="journal-privacy-note">Photos remain private by default. You can explicitly share individual photos on your public profile; customer permission is required. Avoid uploading IDs or images that expose private customer details.</p></section><div class="journal-stage-grid">${journalStages.map(([key, title], index) => `<button type="button" class="journal-stage ${journalStage === key ? 'selected' : ''} ${byStage(key) ? 'complete' : ''}" data-action="journal-select-stage" data-stage="${key}"><span>${index + 1}</span><strong>${esc(title)}</strong><small>${byStage(key) ? 'Photo added' : 'Evidence needed'}</small></button>`).join('')}</div><form id="project-journal-form" class="journal-form" data-project-id="${esc(project.id)}"><div class="journal-form-heading"><h3>Add to the journal</h3><span>${esc(journalStages.find(item => item[0] === journalStage)?.[1] || '')}</span></div><input type="hidden" name="stage" value="${esc(journalStage)}"><label class="form-field"><span>What happened at this stage?</span><textarea name="note" required minlength="4" maxlength="1200" placeholder="Add a short project note…"></textarea></label><label class="form-field"><span>Project photos <small>JPEG, PNG, or WebP · up to 4 photos</small></span><input name="photos" type="file" accept="image/jpeg,image/png,image/webp" multiple required><small>Sunwise resizes photos before encrypted upload. Each stage entry needs at least one photo.</small></label><label class="journal-consent"><input name="includeInPortfolio" type="checkbox"><span>Include this entry in my private work portfolio</span></label><button class="button-primary" type="submit">Save journal entry</button></form><section class="journal-portfolio"><div class="journal-portfolio-head"><div><h3>${journalFilter === 'portfolio' ? 'Portfolio selections' : 'Project timeline'}</h3><p>${project.journal.filter(entry => entry.includeInPortfolio).length} entries selected for the private portfolio</p></div><div class="journal-filter"><button type="button" data-action="journal-filter" data-filter="all" class="${journalFilter === 'all' ? 'active' : ''}">All updates</button><button type="button" data-action="journal-filter" data-filter="portfolio" class="${journalFilter === 'portfolio' ? 'active' : ''}">Portfolio</button></div></div><div class="journal-entry-list">${ordered.map(entry => journalEntryMarkup(project, entry)).join('') || `<div class="empty-state">${journalFilter === 'portfolio' ? 'No entries selected yet. Tick “Include in portfolio” on any journal entry.' : 'Your project journal is empty. Start with the site survey photos.'}</div>`}</div></section>`;
  }
  function loadJournalPhotos() {
    journalPhotoObserver?.disconnect();
    journalImageUrls.forEach(URL.revokeObjectURL);
    journalImageUrls = [];
    const images = [...document.querySelectorAll('.modal img[data-journal-photo]')];
    const load = async img => {
      try {
        const response = await fetch(`/api/projects/${encodeURIComponent(journalProject)}/journal-media/${encodeURIComponent(img.dataset.journalPhoto)}`, { credentials: 'same-origin' });
        if (!response.ok) throw new Error('Photo unavailable');
        const url = URL.createObjectURL(await response.blob());
        journalImageUrls.push(url);
        if (img.isConnected) img.src = url; else URL.revokeObjectURL(url);
      } catch { img.alt = 'Project photo unavailable'; }
    };
    const root = el('.modal .modal-body');
    if ('IntersectionObserver' in window && root) {
      journalPhotoObserver = new IntersectionObserver(entries => entries.forEach(entry => {
        if (entry.isIntersecting) { journalPhotoObserver.unobserve(entry.target); load(entry.target); }
      }), { root, rootMargin: '100px' });
      images.forEach(image => journalPhotoObserver.observe(image));
    } else images.forEach(load);
  }

  window.SunwiseAppHandlers.extend("renderProjectModal", next => function (project) {
    const result = next(project);
    if (!project || portalMode || !apiMode) return result;
    const tabs = el('.modal .detail-tabs');
    if (tabs && !tabs.querySelector('[data-tab="journal"]')) tabs.insertAdjacentHTML('beforeend', '<button class="detail-tab" data-action="detail-tab" data-tab="journal">Journal &amp; portfolio</button>');
    if (detailTab === 'journal') {
      journalProject = project.id;
      el('.modal .modal-body').innerHTML = journalBody(project);
      const footer = el('.modal .modal-foot');
      if (footer) footer.innerHTML = '<button class="button-quiet" data-action="close-modal">Close</button>';
      loadJournalPhotos();
    }
    return result;
  });

  window.SunwiseAppHandlers.extend("equipmentCard", next => function (item) {
    const card = next(item);
    if (!item || item.supplierImportOnly !== true) return card;
    const marker = `<button class="small-action" data-action="open-price-history" data-id="${esc(item.id)}">Price history</button>`;
    const action = `<button class="small-action" data-action="promote-supplier-draft" data-id="${esc(item.id)}">Make available</button>`;
    return card.replace(marker, `${action}${marker}`);
  });

  window.SunwiseAppHandlers.extend("closeModal", next => function (...args) {
    journalPhotoObserver?.disconnect();
    journalImageUrls.forEach(URL.revokeObjectURL);
    journalImageUrls = [];
    return next(...args);
  });
  document.addEventListener('click', async event => {
    const stage = event.target.closest('[data-action="journal-select-stage"]');
    if (stage) { journalStage = stage.dataset.stage; const project = findProject(journalProject); if (project) renderProjectModal(project); return; }
    const filter = event.target.closest('[data-action="journal-filter"]');
    if (filter) { journalFilter = filter.dataset.filter === 'portfolio' ? 'portfolio' : 'all'; const project = findProject(journalProject); if (project) renderProjectModal(project); return; }
    const toggle = event.target.closest('[data-action="journal-portfolio-toggle"]');
    if (toggle) {
      const project = findProject(journalProject), entry = project?.journal?.find(item => item.id === toggle.dataset.entryId);
      if (entry) { entry.includeInPortfolio = toggle.checked; saveState(); const savedScroll = el('.modal .modal-body')?.scrollTop || 0; renderProjectModal(project); const body = el('.modal .modal-body'); if (body) body.scrollTop = savedScroll; }
    }
    const publicPhotoToggle = event.target.closest('[data-action="journal-public-photo-toggle"]');
    if (publicPhotoToggle) {
      const project = findProject(journalProject);
      const entry = project?.journal?.find(item => item.id === publicPhotoToggle.dataset.entryId);
      const photo = entry?.photos?.find(item => item.id === publicPhotoToggle.dataset.photoId);
      if (!project || !photo) return;
      const previous = photo.public === true;
      const savedScroll = el('.modal .modal-body')?.scrollTop || 0;
      publicPhotoToggle.disabled = true;
      photo.public = publicPhotoToggle.checked;
      const saved = await saveState();
      if (!saved) {
        photo.public = previous;
        publicPhotoToggle.checked = previous;
        toast('Photo sharing could not be saved. Check the workspace sync status and try again.', true);
        return;
      }
      renderProjectModal(project);
      const body = el('.modal .modal-body');
      if (body) body.scrollTop = savedScroll;
      toast(photo.public ? 'Photo added to the public profile.' : 'Photo removed from the public profile.');
    }
  });
  async function compressPhoto(file) {
    if (!file.type.startsWith('image/') || file.size > 12 * 1024 * 1024) throw new Error('Choose a JPEG, PNG, or WebP photo under 12 MB.');
    const bitmap = await createImageBitmap(file);
    const scale = Math.min(1, 1800 / Math.max(bitmap.width, bitmap.height));
    const canvas = document.createElement('canvas'); canvas.width = Math.max(1, Math.round(bitmap.width * scale)); canvas.height = Math.max(1, Math.round(bitmap.height * scale));
    const context = canvas.getContext('2d', { alpha: false });
    if (!context) throw new Error('This browser could not prepare the photo.');
    context.drawImage(bitmap, 0, 0, canvas.width, canvas.height); bitmap.close();
    let quality = 0.82, blob;
    do { blob = await new Promise(resolve => canvas.toBlob(resolve, 'image/webp', quality)); quality -= 0.1; } while (blob && blob.size > 1_800_000 && quality >= 0.42);
    if (!blob || blob.size > 2 * 1024 * 1024) throw new Error('This photo could not be compressed under 2 MB. Choose a smaller image.');
    const data = await new Promise((resolve, reject) => { const reader = new FileReader(); reader.onload = () => resolve(String(reader.result).split(',')[1] || ''); reader.onerror = () => reject(new Error('Could not read the photo.')); reader.readAsDataURL(blob); });
    return { name: file.name.slice(0, 120), contentType: 'image/webp', data };
  }
  document.addEventListener('submit', async event => {
    const form = event.target;
    if (form.id !== 'project-journal-form') return;
    event.preventDefault();
    const project = findProject(form.dataset.projectId), files = [...(form.elements.photos.files || [])];
    const note = String(form.elements.note.value || '').trim();
    if (!project || !apiMode) { toast('Sign in to your synced workspace to save project photos.', true); return; }
    if (files.length < 1 || files.length > 4 || note.length < 4) { toast('Add a project note and choose 1 to 4 photos for this stage.', true); return; }
    const button = form.querySelector('[type="submit"]'); button.disabled = true;
    const finish = SunwiseFeedback.beginButton(button, 'Uploading photos…');
    const uploaded = [];
    try {
      for (const file of files) {
        const photo = await compressPhoto(file);
        const response = await fetch(`/api/projects/${encodeURIComponent(project.id)}/journal-media`, { method: 'POST', credentials: 'same-origin', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(photo) });
        const result = await response.json();
        if (!response.ok) throw new Error(result.error || 'Photo upload failed.');
        uploaded.push({ id: result.id, name: result.name, contentType: result.contentType });
      }
      const entry = { id: crypto.randomUUID(), stage: form.elements.stage.value, note, photos: uploaded, includeInPortfolio: form.elements.includeInPortfolio.checked, createdAt: new Date().toISOString() };
      project.journal = Array.isArray(project.journal) ? project.journal : [];
      project.journal.unshift(entry);
      saveState();
      await syncQueue;
      if (syncFailed) {
        project.journal = project.journal.filter(item => item.id !== entry.id);
        for (const photo of uploaded) await fetch(`/api/projects/${encodeURIComponent(project.id)}/journal-media/${encodeURIComponent(photo.id)}`, { method: 'DELETE', credentials: 'same-origin' }).catch(() => {});
        saveState();
        throw new Error('The journal could not sync, so the photos were not attached. Please retry when the workspace is connected.');
      }
      journalFilter = 'all'; renderProjectModal(project); toast('Journal entry saved to this project.');
    } catch (error) {
      for (const photo of uploaded) await fetch(`/api/projects/${encodeURIComponent(project.id)}/journal-media/${encodeURIComponent(photo.id)}`, { method: 'DELETE', credentials: 'same-origin' }).catch(() => {});
      toast(error.message || 'Could not save this journal entry.', true);
    } finally { finish(); if (button.isConnected) button.disabled = false; }
  });

  async function openCatalogImportModal() {
    if (!apiMode) { toast('Catalog imports require a synced installer workspace.', true); return; }
    let aiAvailable = false, paidRequired = false;
    try {
      const response = await fetch('/api/copilot/status', { credentials: 'same-origin', cache: 'no-store' });
      const status = response.ok ? await response.json() : {};
      paidRequired = status.catalogAiAllowed === false;
      aiAvailable = status.catalogAiAllowed === true && status.configured === true;
    } catch { /* The local reader and CSV preview remain available. */ }
    showModal('Import supplier files', paidRequired ? 'Price lists are free. Upgrade to a paid plan for AI technical data and price extraction.' : 'Read price lists on this device or use AI for technical specifications.', `<form id="catalog-import-form" data-ai="${aiAvailable}" data-paid-required="${paidRequired}"><label class="form-field"><span>Price lists and datasheets</span><input type="file" name="importFiles" multiple accept=".pdf,.jpg,.jpeg,.png,.webp,.xlsx,.docx,.csv,application/pdf,image/jpeg,image/png,image/webp"><small>Choose up to 8 PDF, JPG, JPEG, PNG, WebP, Excel (.xlsx), Word (.docx), or CSV files at once.</small></label><small class="auth-hint">Up to 64 MB total, with up to 24 MB per image or non-PDF file. Select images and PDFs together for free text recognition. Excel, Word and mixed formats require AI. Select only CSV files for free price imports up to 1 MB and 2,000 rows.</small><p role="status" aria-live="polite"></p><div data-csv-map></div><div hidden data-review-partial-import><button type="button" class="button-secondary">Review completed items</button></div>${aiAvailable ? '<label class="ai-data-consent"><input type="checkbox" name="consent" required><span>I approve sending these supplier files and their extracted text to the configured AI provider to prepare an import preview. To avoid duplicate extraction charges, identical requests may be cached for up to 24 hours in this encrypted workspace. Results are not applied to inventory unless I choose Apply. Catalog details such as purchase prices are confidential; review the privacy terms before continuing.</span></label>' : ''}<p class="notice">Review product names, sizes, extracted values, prices, and source documents before applying updates. Possible matches are marked for your confirmation.</p></form>`, '<button class="button-quiet" data-action="close-modal">Cancel</button><button class="button-primary" type="submit" form="catalog-import-form">Prepare import preview</button>', true);
  }
  function previewSinglePdf(form, state, report) {
    const file = state.file;
    return new Promise((resolve, reject) => {
      const worker = new Worker('/catalog-pdf-worker.js?v=3');
      const observer = new MutationObserver(() => {
        if (!form.isConnected) finish('Import cancelled.');
      });
      observer.observe(document.querySelector('#modal-root'), { childList: true, subtree: true });
      let timer;
      function finish(error) {
        observer.disconnect();
        clearTimeout(timer);
        worker.terminate();
        if (error) reject(new Error(error));
        else resolve({ items: state.items, sourceNames: [file.name] });
      }
      function resetTimer(ms) {
        clearTimeout(timer);
        timer = setTimeout(() => finish('PDF preparation timed out.'), ms);
      }
      resetTimer(90000);
      report('Checking PDF pages…');
      worker.onerror = () => finish('Could not start the PDF reader. Reload Sunwise and try again.');
      worker.onmessage = ({ data }) => {
        if (data.error) { finish(data.error); return; }
        resetTimer(360000);
        if (data.status) { report(data.status); return; }
        state.start = data.next;
        state.items.push(...data.items);
        if (data.done) finish();
      };
      worker.postMessage({ file, installerId: state.installerId, start: state.start });
    });
  }
  function completedCatalogPreview(batch) {
    const items = [...batch.otherResults.flatMap(result => result.items), ...batch.pdfs.flatMap(pdf => pdf.items)];
    const sources = [
      ...batch.groups.slice(0, batch.otherResults.length).flatMap((group, index) =>
        batch.otherResults[index].skipped ? [] : group.map(file => file.name)),
      ...batch.pdfs.filter(pdf => pdf.start > 0).map(pdf => pdf.file.name)
    ];
    const skipped = batch.otherResults.filter(result => result.skipped).map(result => result.skipped);
    return { items, sourceNames: [...new Set(sources)], skipped };
  }

  function showCatalogPreview({ items, sourceNames, skipped = [] }, unfinished = '') {
    const count = `${items.length} item${items.length === 1 ? '' : 's'} extracted from ${sourceNames.join(' and ')}.`;
    const detail = [unfinished, ...skipped].filter(Boolean).join(' ');
    const notice = detail ? `<p class="notice">Only completed parts are shown. ${esc(detail)} You can upload the unread files or pages separately later.</p>` : '';
    showModal('Review catalog import', `${count} Check each match and its source before applying changes.`,
      notice + importPreviewBody(items, sourceNames), '<button class="button-quiet" data-action="close-modal">Cancel</button><button class="button-primary" type="submit" form="catalog-import-review-form">Apply selected changes</button>', true);
  }

  async function previewCatalogSelection(form, files, report) {
    const installerId = activeInstaller.id;
    const previous = form.batchProgress;
    if (!previous || previous.installerId !== installerId || previous.files.length !== files.length ||
        files.some((file, i) => file !== previous.files[i])) {
      const pdfs = files.filter(file => /\.pdf$/i.test(file.name));
      const others = files.filter(file => !/\.pdf$/i.test(file.name));
      form.batchProgress = {
        files, installerId,
        pdfs: pdfs.map(file => ({ file, installerId, start: 0, items: [] })),
        groups: pdfs.length || others.reduce((sum, file) => sum + file.size, 0) > 12 * 1024 * 1024
          ? others.map(file => [file]) : [others],
        otherResults: []
      };
    }
    const batch = form.batchProgress;
    const checkForm = () => {
      if (!form.isConnected || installerId !== activeInstaller?.id) throw new Error('Reopen the inventory import to continue.');
    };
    while (batch.otherResults.length < batch.groups.length) {
      checkForm();
      const index = batch.otherResults.length;
      const group = batch.groups[index];
      report(`Reading ${group.map(file => file.name).join(', ')}…`);
      const uploads = await Promise.all(group.map(async file => ({
        role: 'combined', name: file.name, contentType: file.type, data: await fileBase64(file)
      })));
      checkForm();
      const response = await fetch('/api/catalog/import-preview', { method: 'POST', credentials: 'same-origin',
        headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ installerId, files: uploads, consent: true }) });
      const result = await response.json().catch(() => ({}));
      if (!response.ok && group.length > 1 && (['catalog_preview_incomplete', 'catalog_preview_timeout'].includes(result.code)
        || [400, 413, 422, 504].includes(response.status))) {
        const middle = Math.ceil(group.length / 2);
        batch.groups.splice(index, 1, group.slice(0, middle), group.slice(middle));
        continue;
      }
      if (!response.ok && group.length === 1 && [400, 413, 422].includes(response.status)) {
        batch.otherResults.push({ items: [], skipped: `${group[0].name} was unreadable. ${result.error || ''}`.trim() });
        continue;
      }
      if (!response.ok || !Array.isArray(result.items)) throw new Error(result.error || 'This part of the catalog could not be read. Retry it or review any completed parts.');
      batch.otherResults.push(result);
    }
    for (const pdf of batch.pdfs) {
      checkForm();
      if (pdf.complete) continue;
      await previewSinglePdf(form, pdf, message => report(`${pdf.file.name} · ${message}`));
      pdf.complete = true;
    }
    checkForm();
    return completedCatalogPreview(batch);
  }

  function readerOptions(files, aiAvailable) {
    const pdf = files.some(f => /\.pdf$/i.test(f.name));
    return `<label class="form-field"><span>How should Sunwise read these files?</span>
      <select name="readerMode"><option value="local">Price list · on this device (free)</option>
      ${aiAvailable ? '<option value="ai">Technical data and prices · AI</option>' : ''}</select></label>
      <div data-reader-help><p>Check the text and prices before saving. Your files stay on this device. The first use downloads the reader.</p>
      ${pdf ? '<label class="form-field">First PDF page<input name="readerStart" type="number" min="1" value="1"></label><label class="form-field">Last page (up to 10 pages per PDF)<input name="readerEnd" type="number" min="1" placeholder="Up to 10 pages"></label>' : ''}</div>`;
  }

  const bulkControls = `<div style="display:flex;align-items:center;gap:8px;flex-wrap:wrap;margin:12px 0">
    <button type="button" class="button-secondary" data-import-select="all">Check all</button>
    <button type="button" class="button-quiet" data-import-select="none">Clear all</button>
    <small role="status" data-import-count></small>
  </div>`;
  function updateImportSelection(form, action) {
    const selector = {
      'reader-review': 'input[name="verified"]',
      'supplier-price-import-review-form': 'input[name="selectedRows"]',
      'catalog-import-review-form': 'input[name^="include-"]'
    }[form.id];
    const status = form.querySelector('[data-import-count]');
    if (!selector || !status) return;
    let checked = 0, skipped = 0;
    for (const box of form.querySelectorAll(selector)) {
      if (box.disabled) continue;
      if (action === 'none') box.checked = false;
      if (action === 'all') {
        if (form.id === 'reader-review' && (!form.elements['product-'+box.value].value.trim() ||
          !form.elements['cost-'+box.value].value.trim() || !form.elements['kind-'+box.value].value)) {
          if (!box.checked) skipped++;
          continue;
        }
        const card = box.closest('.catalog-import-row');
        if (card?.dataset.updateId && !card.dataset.sourceSpecFields &&
            !card.querySelector('[data-import-price-update]:checked')) {
          if (!box.checked) skipped++;
          continue;
        }
        box.checked = true;
      }
      if (box.checked) checked++;
    }
    status.textContent = checked + ' selected' + (skipped ? ' · ' + skipped + (form.id === 'reader-review' ? ' need a model, cost or category' : ' need a price choice') : '');
  }
  document.addEventListener('click', event => {
    const button = event.target.closest('[data-import-select]');
    if (button?.form) updateImportSelection(button.form, button.dataset.importSelect);
  });
  document.addEventListener('change', event => {
    const field = event.target;
    if (field.form && field.matches('input[name="verified"], input[name="selectedRows"], input[name^="include-"]')) {
      updateImportSelection(field.form);
    }
  });


  function showReadPrices({rows,skipped}, installerId) {
    const categories = ['Inverter','Battery','Solar panel','Controller','Cable','Breaker','Protection','Accessories','Mounting hardware','Other'];
    const line = (row,i) => `<section class="notice" style="background:white;color:inherit;border:1px solid #dde6df;overflow-wrap:anywhere">
      <small>${esc(row.source)} · ${esc(row.raw)}</small>
      <label class="form-field">Model or item<input name="product-${i}" maxlength="120" value="${esc(row.name)}"></label>
      <label class="form-field">Purchase cost (₦)<input name="cost-${i}" inputmode="decimal" value="${esc(row.price)}"></label>
      <label class="form-field">Category<select name="kind-${i}"><option value="">Choose category</option>${categories.map(c => '<option' + (c===row.category?' selected':'') + '>'+c+'</option>').join('')}</select></label>
      <label><input type="checkbox" name="verified" value="${i}"> Include this checked price</label></section>`;
    const priced = [], other = [];
    rows.forEach((row,i) => (row.price ? priced : other).push(line(row,i)));
    showModal('Check scanned prices', `${priced.length} possible prices in ${rows.length} lines. Check models and costs. Review selling prices with a 30% markup on the next screen.`,
      `<form id="reader-review" data-owner="${esc(installerId)}">${skipped.map(s=>'<p class="notice">'+esc(s)+'</p>').join('')}
       <label class="form-field">Brand or supplier for these items<input required name="brand" maxlength="120"></label>
       <label class="form-field">Price effective date<input required type="date" name="validFrom"></label>
       <p>Only checked rows go to Sunwise for a purchase cost preview. New items stay on order.</p>
       ${bulkControls}${priced.join('')}${other.length ? '<details'+(priced.length?'':' open')+'><summary>Other lines · '+other.length+' (enter any missing prices)</summary>'+other.join('')+'</details>' : ''}
       </form>`, '<button class="button-quiet" data-action="back-modal">Back</button><button class="button-primary" type="submit" form="reader-review">Preview checked prices</button>', true);
  }
  document.addEventListener('submit', async event => {
      const form = event.target;
      if (form.id !== 'reader-review') return;
      event.preventDefault();
      if (form.busy || String(activeInstaller?.id) !== form.dataset.owner) return;
      const data = new FormData(form), selected = [];
      for (const i of data.getAll('verified')) {
        const name = data.get('product-'+i).trim(), cost = data.get('cost-'+i).trim(), kind = data.get('kind-'+i);
        if (!name || !cost || !kind) {
          form.elements[(!name?'product-':!cost?'cost-':'kind-')+i].focus();
          toast('Check the item name, price and category for each selected row.',true);
          return;
        }
        selected.push([name,cost,data.get('brand').trim(),kind,data.get('validFrom'),name,'Scanned from '+form.elements['product-'+i].closest('section').querySelector('small').textContent]);
      }
      if (!selected.length) { toast('Check at least one price to preview.',true); return; }
      form.busy = true;
      try {
        const columns = {name:0,price_ngn:1,brand:2,kind:3,valid_from:4,sku:5,review_note:6};
        await previewSupplierCsv(window.SunwiseSupplierCsv.combine([{headers:Object.keys(columns),columns,rows:selected}]), form);
      } catch (error) { toast(error.message,true); }
      finally { form.busy = false; }
  });


  function supplierCsv(files) {
    return files.length && files.every(file => /\.csv$/i.test(file.name));
  }
  const csvLabels = { name: 'Product or model', price_ngn: 'Purchase cost (₦)', brand: 'Brand or supplier', kind: 'Category', valid_from: 'Price effective date', sku: 'SKU' };
  function mappingMarkup(sheet, n) {
    if (sheet.standard) return '';
    return '<fieldset style="min-width:0;overflow-wrap:anywhere;border:0;padding:0;margin:1rem 0"><legend>' + esc(sheet.filename) + '</legend>' + Object.entries(csvLabels).map(([key,label]) => {
      const id = 'csv-' + n + '-' + key;
      const fixed = ['brand','kind','valid_from'].includes(key);
      const options = sheet.headers.map((h,i) => '<option value="' + i + '"' + (i === sheet.columns[key] ? ' selected' : '') + '>' + esc((h || 'Column ' + (i+1)).slice(0,60) + ' · ' + (sheet.rows[0]?.[i] || '').slice(0,40)) + '</option>').join('');
      const fallback = key === 'sku' ? 'Use product name' : fixed ? 'Set for all rows' : 'Choose column';
      const input = key === 'kind' ? '<select name="' + id + '-fixed"><option value="">Choose category</option>' + ['Inverter','Battery','Solar panel','Controller','Cable','Breaker','Protection','Accessories','Mounting hardware','Other'].map(c => '<option>' + c + '</option>').join('') + '</select>' : '<input name="' + id + '-fixed" maxlength="120" type="' + (key === 'valid_from' ? 'date' : 'text') + '" placeholder="Enter once for all rows">';
      return '<label class="form-field"><span>' + label + '</span><select style="max-width:100%;min-width:0" data-column="' + id + '" name="' + id + '"><option value="-1">' + fallback + '</option>' + options + '</select></label>' + (fixed ? '<label class="form-field" data-fixed="' + id + '"><span>' + label + ' for all rows</span>' + input + '</label>' : '');
    }).join('') + '</fieldset>';
  }
  function mappedPrices(form) {
    if (!form.priceSheets) throw new Error(form.csvError || 'Wait for the CSV columns to load.');
    return window.SunwiseSupplierCsv.combine(form.priceSheets.map((sheet,n) => {
      if (sheet.standard) return sheet;
      const columns = { ...sheet.columns }, defaults = {};
      for (const [key,label] of Object.entries(csvLabels)) {
        const id = 'csv-' + n + '-' + key;
        columns[key] = Number(form.elements[id].value);
        if (columns[key] < 0 && key !== 'sku') {
          defaults[key] = form.elements[id + '-fixed']?.value.trim();
          if (!defaults[key]) throw new Error('Choose ' + label.toLowerCase() + ' for ' + sheet.filename + '.');
        }
      }
      if (columns.review_note >= 0 && Object.keys(csvLabels).some(k => columns[k] === columns.review_note)) throw new Error('Keep the review note separate from product and price fields.');
      return { ...sheet, columns, defaults };
    }));
  }
  document.addEventListener('change', async event => {
    const input = event.target;
    if (!['importFiles','csvFile'].includes(input.name) || !['catalog-import-form','supplier-price-import-preview-form'].includes(input.form?.id)) return;
    const form = input.form, consent = form.elements.consent, status = form.querySelector('[role="status"]');
    const box = form.querySelector('[data-csv-map]');
    const files = [...input.files];
    const selection = form.csvSelection = {};
    form.priceSheets = null;
    form.batchProgress = null;
    form.csvError = '';
    box.innerHTML = '';
    const partial = form.querySelector('[data-review-partial-import]');
    if (partial) partial.hidden = true;
    const local = supplierCsv(files);
    function useAI(enabled) {
      if (!consent) return;
      consent.checked = false;
      consent.required = enabled;
      consent.closest('label').style.display = enabled ? '' : 'none';
    }
    const available = form.dataset?.ai === 'true';
    useAI(!local && available);
    status.textContent = '';
    if (partial) partial.onclick = null;
    if (files.length && files.every(f=>/\.(jpe?g|png|webp|pdf)$/i.test(f.name))) {
      box.innerHTML = readerOptions(files,available);
      const mode = form.elements.readerMode;
      mode.onchange = () => {
        useAI(mode.value === 'ai');
        box.querySelector('[data-reader-help]').hidden = mode.value === 'ai';
        status.textContent = '';
      };
      mode.onchange();
      return;
    }
    if (!available && !local && files.length) status.textContent = form.dataset?.paidRequired === 'true' ? 'This file selection requires a paid plan. Choose images and PDFs together or CSV files separately for free.' : 'AI is unavailable. Choose only images and PDFs or only CSV files.';
    if (!local) return;
    if (consent && available) {
      box.innerHTML = '<label><input type="checkbox" name="csvAI"> Use AI for technical specifications instead</label><div data-fields></div>';
      form.elements.csvAI.onchange = () => {
        useAI(form.elements.csvAI.checked);
        box.querySelector('[data-fields]').hidden = form.elements.csvAI.checked;
        status.textContent = form.elements.csvAI.checked ? 'AI uses your allowance.' : form.csvError || 'Review purchase prices without AI.';
      };
    }
    try {
      if (files.length > 8 || files.reduce((sum,f) => sum + f.size,0) > 1000000) throw new Error('For free price imports, select up to 8 CSV files totalling 1 MB or less.');
      const sheets = await Promise.all(files.map(async f => ({ ...window.SunwiseSupplierCsv.inspect(await f.text()), filename: f.name })));
      if (form.csvSelection !== selection) return;
      const fields = consent && available ? box.querySelector('[data-fields]') : box;
      fields.innerHTML = sheets.map(mappingMarkup).join('');
      for (const select of fields.querySelectorAll('[data-column]')) {
        const fixed = fields.querySelector('[data-fixed="' + select.dataset.column + '"]');
        if (fixed) {
          select.onchange = () => { fixed.style.display = select.value === '-1' ? '' : 'none'; };
          select.onchange();
        }
      }
      form.priceSheets = sheets;
      if (!form.elements.csvAI?.checked) status.textContent = sheets.every(s => s.standard) ? 'Review private purchase costs without AI.' : 'Check the columns below. The sample shows the first row. Only use supplier purchase prices in naira.';
    } catch (error) {
      if (form.csvSelection !== selection) return;
      form.csvError = error.message;
      if (!form.elements.csvAI?.checked) status.textContent = error.message;
    }
  });

  async function previewSupplierCsv(csv, form) {
    await syncQueue;
    if (!form.isConnected) return;
    if (form.id === 'reader-review' && String(activeInstaller?.id) !== form.dataset.owner) throw new Error('Reopen the inventory in your account.');
    const response = await fetch('/api/catalog/prices/import-preview', { method: 'POST', credentials: 'same-origin', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ csv }) });
    const result = await response.json();
    if (!response.ok) throw new Error(result.error || 'Could not read the supplier CSV.');
    if (form.isConnected) await showSupplierPricePreview(result);
  }
  async function fileBase64(file) {
    return new Promise((resolve, reject) => { const reader = new FileReader(); reader.onload = () => resolve(String(reader.result).split(',')[1] || ''); reader.onerror = () => reject(new Error('Could not read the selected file.')); reader.readAsDataURL(file); });
  }
  function openSupplierPriceImportModal(notice = '') {
    if (!apiMode) { toast('Supplier price imports require a synced installer workspace.', true); return; }
    const template = 'sku,name,brand,kind,price_ngn,valid_from%0AS-001,Hybrid X 5K,Acme,inverter,250000,2026-12-01';
    showModal('Import supplier prices', notice || 'Review supplier prices before applying any changes.', `<form id="supplier-price-import-preview-form"><label class="form-field"><span>Supplier CSV file</span><input name="csvFile" type="file" accept=".csv,text/csv" required><small>UTF-8 CSV · maximum 1 MB and 2,000 rows. Match your columns below.</small></label><p role="status"></p><div data-csv-map></div><p class="auth-hint">Use the official <a href="data:text/csv;charset=utf-8,${template}" download="sunwise-supplier-price-template.csv">CSV template</a>. Supplier costs stay private. Review the suggested 30% markup before applying.</p><p class="notice">New records remain supplier drafts marked “On order” until you complete and verify their datasheet. They cannot be added to a quote while incomplete.</p></form>`, '<button class="button-quiet" data-action="close-modal">Cancel</button><button class="button-primary" type="submit" form="supplier-price-import-preview-form">Preview price changes</button>', true);
  }
  const markupControls = `<div style="display:flex;gap:12px;align-items:end;flex-wrap:wrap;margin-top:12px">
    <label class="form-field">Markup (%)<input type="number" inputmode="decimal" min="0" step="0.01" value="30" name="batchMarkup" style="width:110px"></label>
    <button type="button" class="button-secondary" data-batch-markup>Apply to all</button>
    </div><small role="status" data-markup-result>Replaces edited selling prices in this preview. Select rows separately to save them.</small>`;
  function applyMarkup(form) {
    const field = form.elements.batchMarkup;
    const result = form.querySelector('[data-markup-result]');
    const percent = Number(field.value);
    if (!field.value || !field.checkValidity() || !Number.isFinite(percent) || percent < 0) {
      result.textContent = 'Enter a percentage of zero or more with up to two decimal places.';
      field.focus();
      return;
    }
    const updates = [];
    for (const price of form.querySelectorAll('[data-selling-current], [name^="price-"], [data-import-price-value="sellingPrice"]')) {
      const card = price.closest('.catalog-import-row');
      if (card?.querySelector('[name^="include-"]')?.disabled) continue;
      const cost = Number(price.dataset.purchaseCost ?? card?.querySelector('[name^="cost-"], [data-import-price-value="purchaseCost"]')?.value);
      if (!(cost > 0)) continue;
      const kobo = Math.round(Math.round(cost * 100) * (10000 + Math.round(percent * 100)) / 10000);
      if (!Number.isSafeInteger(kobo)) { result.textContent = 'Price too large. Reduce the markup.'; return; }
      updates.push([price, kobo / 100]);
    }
    for (const [price, value] of updates) {
      price.value = String(value);
      if (price.dataset.sameCost === 'true') {
        const box = price.closest('tr').querySelector('[name="selectedRows"]');
        box.disabled = Number(price.dataset.sellingCurrent) === value;
        if (box.disabled) box.checked = false;
      }
    }
    updateImportSelection(form);
    result.textContent = updates.length ? percent + '% markup applied to ' + updates.length + ' preview prices. Review and select rows to save.' : 'No eligible items with purchase costs.';
  }
  document.addEventListener('click', event => {
    const button = event.target.closest('[data-batch-markup]');
    if (button?.form) applyMarkup(button.form);
  });
  document.addEventListener('keydown', event => {
    if (event.key === 'Enter' && event.target.name === 'batchMarkup' && event.target.form) {
      event.preventDefault();
      applyMarkup(event.target.form);
    }
  });
  function supplierPriceRowsMarkup(result) {
    const formatNgn = value => value == null ? '—' : `₦${Number(value).toLocaleString('en-NG', { maximumFractionDigits: 2 })}`;
    const statuses = { added: 'New supplier draft', changed: 'Purchase cost changes', unchanged: 'Same cost', rejected: 'Rejected' };
    return `<div class="supplier-price-summary">${Object.entries(result.summary || {}).map(([key, count]) => `<span><strong>${Number(count) || 0}</strong> ${esc(statuses[key] || key)}</span>`).join('')}</div><p class="auth-hint">Selling prices start at purchase cost plus 30%. Edit before applying or clear to keep an existing price. Purchase costs stay private. New drafts need stock and specification checks before quoting.</p><form id="supplier-price-import-review-form"><input type="hidden" name="token" value="${esc(result.token)}">${markupControls}${bulkControls}<div class="supplier-price-table-wrap"><table class="supplier-price-table"><thead><tr><th>Apply</th><th>Supplier row</th><th>Inventory item</th><th>Previous purchase cost</th><th>Imported purchase cost</th><th>Valid from</th><th>Status</th></tr></thead><tbody>${(result.rows || []).map(row => {
      const selectable = ['added', 'changed', 'unchanged'].includes(row.status);
      const sameCost = row.status === 'unchanged';
      const suggested = Math.round(Math.round(Number(row.priceNgn) * 100) * 13 / 10) / 100;
      const current = Number(row.sellingPriceNgn || 0);
      const changedPrice = current > 0 && current !== suggested;
      const label = [row.brand, row.name].filter(Boolean).join(' ');
      const statusText = row.status === 'rejected' ? `${statuses[row.status]} · ${row.reason || 'Check this row.'}` : statuses[row.status] || row.status;
      return `<tr><td>${selectable ? `<input type="checkbox" name="selectedRows" value="${Number(row.rowNumber)}" ${sameCost && current === suggested ? 'disabled' : row.reviewNote || changedPrice || sameCost ? '' : 'checked'} aria-label="Apply row ${Number(row.rowNumber)}">` : '—'}</td><td>${Number(row.rowNumber)}${row.sku ? `<small>${esc(row.sku)}</small>` : ''}</td><td>${esc(label)}<small>${esc(row.category || '')}</small>${selectable ? `<label class="form-field">Selling price (₦)<input type="number" min="0.01" step="0.01" inputmode="decimal" name="sell-${Number(row.rowNumber)}" data-purchase-cost="${Number(row.priceNgn)}" data-selling-current="${current}" data-same-cost="${sameCost}" value="${suggested}" placeholder="Per unit"></label>${current ? '<small>Current selling price ' + esc(formatNgn(current)) + '</small>' : ''}` : ''}${row.reviewNote ? `<small><strong>Check</strong> ${esc(row.reviewNote)}</small>` : ''}</td><td data-label="Previous cost">${formatNgn(row.previousCostNgn)}</td><td data-label="Purchase cost">${formatNgn(row.priceNgn)}</td><td data-label="Valid from">${esc(row.validFrom || '—')}</td><td><span class="supplier-price-status is-${esc(row.status)}">${esc(statusText)}</span></td></tr>`;
    }).join('')}</tbody></table></div></form>`;
  }
  document.addEventListener('input', event => {
    const field = event.target;
    if (field.form?.id !== 'supplier-price-import-review-form' || !field.hasAttribute('data-selling-current')) return;
    const box = field.closest('tr').querySelector('[name="selectedRows"]');
    const edited = field.value !== '' && Number(field.value) !== Number(field.dataset.sellingCurrent);
    if (field.dataset.sameCost === 'true') box.disabled = !edited;
    if (box.disabled || edited) box.checked = edited;
    updateImportSelection(field.form);
  });
  async function showSupplierPricePreview(result) {
    showModal('Review supplier prices', `${result.rows.length} supplier row${result.rows.length === 1 ? '' : 's'} checked. Review your selling prices and select the rows to apply.`, supplierPriceRowsMarkup(result), '<button class="button-quiet" data-action="back-modal">Back</button><button class="button-primary" type="submit" form="supplier-price-import-review-form">Apply selected rows</button>', true);
  }
  function openSupplierDraftPromotion(item) {
    const validation = window.SunwiseCatalogValidation.validateCatalogItem(item);
    if (!validation.valid) {
      const detail = [...(validation.missing || []), ...(validation.invalid || []).map(field => `${field} (invalid)`)];
      toast(`Complete the datasheet fields${detail.length ? `: ${detail.join(', ')}` : ''} before making this item available.`, true);
      addEquipmentModal(item.id);
      return;
    }
    const label = [item.brand, item.name].filter(Boolean).join(' ');
    const body = `<form id="supplier-draft-promote-form" data-item-id="${esc(item.id)}"><div class="form-grid"><div class="form-field full"><label for="supplier-draft-selling-price">Customer selling price (₦)</label><input id="supplier-draft-selling-price" name="sellingPriceNgn" type="number" min="0.01" step="0.01" required value="${Number(item.price) > 0 ? Number(item.price) : ''}" placeholder="Enter the price customers will see"></div><div class="form-field full"><label for="supplier-draft-stock">Availability</label><select id="supplier-draft-stock" name="stock" required><option value="">Choose availability</option><option>In stock</option><option>Low stock</option></select></div></div><label class="ai-data-consent"><input name="confirmDatasheet" type="checkbox" required><span>I checked this exact model’s technical data against its manufacturer datasheet and confirmed the selected stock availability.</span></label><p class="notice">Check the selling price, stock and specifications. This item becomes selectable in quotations after you confirm.</p></form>`;
    showModal('Add to available inventory', label, body, '<button class="button-quiet" data-action="back-modal">Back</button><button class="button-primary" type="submit" form="supplier-draft-promote-form">Confirm and make available</button>', true);
  }
  document.addEventListener('click', async event => {
    if (event.target.closest('[data-action="open-supplier-price-import"]')) { openSupplierPriceImportModal(); return; }
    const promoteButton = event.target.closest('[data-action="promote-supplier-draft"]');
    if (promoteButton) {
      const item = db.catalog.find(entry => String(entry.id) === String(promoteButton.dataset.id));
      if (!item || item.supplierImportOnly !== true) { toast('This supplier draft is no longer available. Refresh the inventory.', true); return; }
      if (!apiMode) { toast('Adding a supplier draft to available inventory requires a synced workspace.', true); return; }
      openSupplierDraftPromotion(item);
      return;
    }
    const historyButton = event.target.closest('[data-action="open-price-history"]');
    if (historyButton) {
      historyButton.disabled = true;
      try {
        const response = await fetch(`/api/catalog/prices/history?catalogItemId=${encodeURIComponent(historyButton.dataset.id || '')}`, { credentials: 'same-origin', cache: 'no-store' });
        const result = await response.json();
        if (!response.ok) throw new Error(result.error || 'Could not load price history.');
        const format = value => value == null ? 'Not set' : `₦${Number(value).toLocaleString('en-NG', { maximumFractionDigits: 2 })}`;
        const sourceNames = { installer: 'Inventory price update', distributor_import: 'Distributor price list', supplier_import: 'Supplier price list' };
        const rows = (result.history || []).map(entry => {
          const recorded = new Date(entry.recordedAt);
          const recordedLabel = Number.isFinite(recorded.getTime()) ? new Intl.DateTimeFormat('en-NG', { dateStyle: 'medium', timeStyle: 'short' }).format(recorded) : 'Date unavailable';
          return `<tr><td>${esc(entry.validFrom || '—')}<small>Recorded ${esc(recordedLabel)}</small></td><td>${format(entry.purchaseCostNgn)}</td><td>${format(entry.sellingPriceNgn)}</td><td>${esc(sourceNames[entry.source] || 'Inventory price update')}</td></tr>`;
        }).join('');
        const content = `<p class="auth-hint">Purchase costs are private to this installer workspace. Historical entries are retained for comparison, even if their inventory item is later removed.</p>${rows ? `<div class="supplier-price-table-wrap"><table class="supplier-price-table"><thead><tr><th>Effective date</th><th>Purchase cost</th><th>Selling price</th><th>Source</th></tr></thead><tbody>${rows}</tbody></table></div>` : '<p class="empty-state">No price changes have been recorded for this inventory item yet.</p>'}${result.truncated ? '<p class="auth-hint">Showing the most recent 100 records.</p>' : ''}`;
        showModal('Price history', [result.item.brand, result.item.name].filter(Boolean).join(' '), content, '<button class="button-primary" data-action="close-modal">Done</button>', true);
      } catch (error) { toast(error.message || 'Could not load price history.', true); }
      finally { historyButton.disabled = false; }
      return;
    }
    if (!event.target.closest('[data-action="open-price-benchmarks"]')) return;
    if (!apiMode) { toast('Price benchmarks require a synced installer workspace.', true); return; }
    const button = event.target.closest('[data-action="open-price-benchmarks"]');
    button.disabled = true;
    try {
      const response = await fetch('/api/catalog/price-benchmarks', { credentials: 'same-origin', cache: 'no-store' });
      const result = await response.json();
      if (!response.ok) throw new Error(result.error || 'Could not load price comparisons.');
      const comparisons = result.comparisons || [];
      const rows = comparisons.map(comparison => {
        const item = db.catalog.find(entry => String(entry.id) === String(comparison.catalogItemId));
        if (!item) return '';
        const current = `Your selling price: ₦${Number(item.price || 0).toLocaleString('en-NG')}`;
        if (comparison.status !== 'available') return `<li><strong>${esc([item.brand, item.name].filter(Boolean).join(' '))}</strong><span>${current} · not enough shared price data yet</span></li>`;
        const direction = comparison.percentVsMedian === 0 ? 'at' : comparison.percentVsMedian > 0 ? `${comparison.percentVsMedian}% above` : `${Math.abs(comparison.percentVsMedian)}% below`;
        return `<li><strong>${esc([item.brand, item.name].filter(Boolean).join(' '))}</strong><span>${current} · ${direction} the ₦${(comparison.medianSellingPriceKobo / 100).toLocaleString('en-NG')} median · ${esc(comparison.region)} · ${esc(comparison.month)}</span></li>`;
      }).filter(Boolean).join('');
      const contributionNote = result.dataUseConsent
        ? '<p>Your eligible selling-price history can contribute to anonymous medians. Turn sharing off any time in account settings.</p>'
        : '<div class="notice">Price sharing is off for your account. You can still view qualifying market medians; opt in from account settings if you want your eligible selling prices to contribute.</div><button type="button" class="button-secondary" data-action="open-price-data-settings">Review sharing preference</button>';
      const body = `${contributionNote}<p>Only anonymized selling-price medians are shown, and only for a product and region with at least five consenting installers. Purchase costs and other installers’ identities are never shown.</p><ul class="price-benchmark-list">${rows || '<li>No comparable inventory items yet.</li>'}</ul>`;
      showModal('Price benchmarks', 'Compare your selling prices with a privacy-protected market median.', body, '<button class="button-primary" data-action="close-modal">Done</button>', true);
    } catch (error) { toast(error.message || 'Could not load price comparisons.', true); }
    finally { button.disabled = false; }
  });
  document.addEventListener('click', event => {
    if (!event.target.closest('[data-action="open-price-data-settings"]')) return;
    closeModal();
    window.openAccountSettings?.();
  });
  document.addEventListener('submit', async event => {
    if (event.target.id === 'supplier-draft-promote-form') {
      event.preventDefault();
      const form = event.target, item = db.catalog.find(entry => String(entry.id) === String(form.dataset.itemId));
      if (!item || item.supplierImportOnly !== true) { toast('This supplier draft is no longer available. Refresh the inventory.', true); return; }
      if (!apiMode) { toast('Adding a supplier draft to available inventory requires a synced workspace.', true); return; }
      if (syncFailed) { toast('Resolve the pending workspace sync before changing inventory.', true); return; }
      const button = document.querySelector('#modal-root button[form="supplier-draft-promote-form"]');
      if (button) button.disabled = true;
      const finish = SunwiseFeedback.beginButton(button, 'Updating inventory…');
      try {
        await syncQueue;
        if (syncFailed) throw new Error('Resolve the pending workspace sync before changing inventory.');
        const response = await fetch('/api/catalog/supplier-drafts/promote', {
          method: 'POST', credentials: 'same-origin', headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ catalogItemId: item.id, baseVersion: apiVersion, stock: form.elements.stock.value, sellingPriceNgn: Number(form.elements.sellingPriceNgn.value), confirmDatasheet: form.elements.confirmDatasheet.checked })
        });
        const result = await response.json();
        if (response.status === 409) {
          closeModal();
          await refreshWorkspaceFromServer();
          throw new Error(result.error || 'Inventory changed in another tab. The latest inventory has been loaded.');
        }
        if (!response.ok) throw new Error(result.error || 'Could not make this inventory item available.');
        Object.assign(item, result.item);
        apiVersion = result.version;
        syncFailed = false;
        setWorkspaceSyncStatus('All changes saved', 'success');
        closeModal();
        render();
        toast('Item is now available for quotations.');
      } catch (error) { toast(error.message || 'Could not make this inventory item available.', true); }
      finally { finish(); if (button?.isConnected) button.disabled = false; }
      return;
    }
    if (event.target.id === 'supplier-price-import-preview-form') {
      event.preventDefault();
      const form = event.target, file = form.elements.csvFile.files?.[0];
      if (!file || !/\.csv$/i.test(file.name)) { toast('Choose a CSV price list.', true); return; }
      if (file.size > 1_000_000) { toast('Supplier CSV files must be 1 MB or smaller.', true); return; }
      const button = document.querySelector('#modal-root button[form="supplier-price-import-preview-form"]');
      if (button) button.disabled = true;
      const finish = SunwiseFeedback.beginButton(button, 'Checking rows…');
      try {
        await previewSupplierCsv(mappedPrices(form), form);
      } catch (error) { toast(error.message || 'Could not prepare supplier price preview.', true); }
      finally { finish(); if (button?.isConnected) button.disabled = false; }
      return;
    }
    if (event.target.id !== 'supplier-price-import-review-form') return;
    event.preventDefault();
    const form = event.target, token = String(form.elements.token?.value || ''), selectedRows = [...form.querySelectorAll('input[name="selectedRows"]:checked')].map(input => Number(input.value));
    if (!selectedRows.length) { toast('Select at least one row to apply.', true); return; }
    const sellingPrices = {};
    for (const id of selectedRows) {
      const field = form.elements['sell-'+id];
      if (field?.value && Number(field.value) !== Number(field.dataset.sellingCurrent)) sellingPrices[id] = Number(field.value);
    }
    const button = document.querySelector('#modal-root button[form="supplier-price-import-review-form"]');
    if (button) button.disabled = true;
    const finish = SunwiseFeedback.beginButton(button, 'Applying selected rows…');
    try {
      await syncQueue;
      const response = await fetch('/api/catalog/prices/import-confirm', { method: 'POST', credentials: 'same-origin', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ token, selectedRows, sellingPrices }) });
      const result = await response.json();
      if (!response.ok) throw new Error(result.error || 'Could not apply the supplier price import.');
      db.catalog = result.catalog;
      apiVersion = result.version;
      clearServerWorkspaceCaches();
      closeModal();
      render();
      const parts = [result.added ? `${result.added} supplier draft${result.added === 1 ? '' : 's'} added` : '', result.changed ? `${result.changed} inventory price${result.changed === 1 ? '' : 's'} updated` : ''].filter(Boolean);
      toast(parts.join(' · ') || 'No selected price changes were needed.');
    } catch (error) { toast(error.message || 'Could not apply the supplier price import.', true); }
    finally { finish(); if (button?.isConnected) button.disabled = false; }
  });
  function importTechnicalSpecsMarkup(category, specs = {}, index) {
    const fields = window.SunwiseCatalogSpecs?.fieldsFor(category) || [];
    if (!fields.length) return '';
    const validation = window.SunwiseCatalogSpecs.normalize(category, specs);
    const summary = validation.ready ? 'Complete · verify against the datasheet' : `${validation.missing.length} required field${validation.missing.length === 1 ? '' : 's'} missing`;
    const controls = fields.map(field => {
      const value = specs[field.key] ?? '', isChemistry = field.key === 'chemistry', isControllerType = field.key === 'controllerType', isControllerText = category === 'Controller' && ['systemVoltages', 'maxPvVoc', 'pvInputWByVoltage'].includes(field.key), isTemperature = ['tcVoc', 'tcVmp'].includes(field.key);
      const choices = window.SunwiseCatalogSpecs.protectionOptions[field.key];
      const control = choices ? '<select data-import-spec-field="'+esc(field.key)+'"><option value="">Choose</option>'+Object.entries(choices).map(([key,label])=>'<option value="'+key+'" '+(Number(value)===Number(key)?'selected':'')+'>'+label+'</option>').join('')+'</select>' : isChemistry
        ? `<select data-import-spec-field="${esc(field.key)}"><option value="">Select chemistry</option>${[['lifepo4', 'LiFePO₄'], ['agm', 'AGM'], ['gel', 'Gel'], ['tubular', 'Tubular']].map(([key, label]) => `<option value="${key}" ${String(value).toLowerCase() === key ? 'selected' : ''}>${label}</option>`).join('')}</select>`
        : isControllerType
          ? `<select data-import-spec-field="${esc(field.key)}"><option value="">Select type</option>${[['mppt', 'MPPT'], ['pwm', 'PWM']].map(([key, label]) => `<option value="${key}" ${String(value).toLowerCase() === key ? 'selected' : ''}>${label}</option>`).join('')}</select>`
          : `<input data-import-spec-field="${esc(field.key)}" type="${isControllerText ? 'text' : 'number'}" ${isControllerText ? 'maxlength="120"' : `step="any" ${isTemperature ? 'min="-0.1" max="-0.0000001"' : 'min="0"'}`} value="${esc(value)}" placeholder="From manufacturer datasheet">`;
      return `<label class="form-field"><span>${esc(field.label)}${field.unit ? ` · ${esc(field.unit)}` : ''}</span>${control}</label>`;
    }).join('');
    return `<details class="equipment-technical-specs catalog-import-specs"><summary>Datasheet specifications <small>${esc(summary)}</small></summary><div class="form-grid equipment-technical-grid">${controls}</div><p class="auth-hint">Use values shown in the manufacturer’s document. Matched items keep their existing values when the document does not state a field.</p></details>`;
  }
  function importRowSpecs(card) {
    const specs = Object.fromEntries([...card.querySelectorAll('[data-import-spec-field]')].map(input => [input.dataset.importSpecField, input.value.trim()]).filter(([, value]) => value !== ''));
    const category = card.dataset.importSpecCategory || '';
    const capacity = card.querySelector('input[name^="capacity-"]')?.value;
    if (category === 'Solar panel' && specs.wp == null && Number(capacity) > 0) specs.wp = String(capacity);
    return specs;
  }
  function renderImportRowSpecs(card, category) {
    const categorySelect = card.querySelector('[data-import-category]');
    const canonicalCategory = window.SunwiseCatalogValidation?.sizingCategory(category) || category;
    const previousCategory = card.dataset.importSpecCategory || '';
    card._technicalSpecDraft ||= {};
    if (previousCategory) card._technicalSpecDraft[previousCategory] = importRowSpecs(card);
    card.dataset.importSpecCategory = canonicalCategory;
    const specs = { ...(card._technicalSpecDraft[canonicalCategory] || {}) };
    const capacity = card.querySelector('input[name^="capacity-"]')?.value;
    if (canonicalCategory === 'Solar panel' && specs.wp == null && Number(capacity) > 0) specs.wp = String(capacity);
    const host = card.querySelector('[data-import-specs]');
    if (host) host.innerHTML = importTechnicalSpecsMarkup(canonicalCategory, specs, categorySelect?.name || '');
  }
  function importPreviewBody(items, sourceNames) {
    const categories = [...new Set([...allEquipmentCategories(), ...items.map(item => item.category).filter(Boolean)])];
    const sourceLabel = (Array.isArray(sourceNames) ? sourceNames.map(source => typeof source === 'string' ? source : source.name) : [sourceNames]).filter(Boolean).join(' · ');
    return `<p class="muted catalog-import-source">Source files: ${esc(sourceLabel)}. Review the source page and each suggested match. New electrical products need complete datasheet fields; matched items can receive partial technical updates and separately selected price updates.</p><form id="catalog-import-review-form" data-source-name="${esc(sourceLabel)}">${markupControls}${bulkControls}<div class="catalog-import-rows">${items.map((item, index) => {
      const existing = item.duplicateId ? db.catalog.find(entry => entry.id === item.duplicateId) : null;
      const category = window.SunwiseCatalogValidation?.sizingCategory(existing?.category || item.category) || (existing?.category || item.category);
      const hasCitedPrice = Boolean(item.priceSourceText);
      const hasCitedSpecs = Boolean(item.datasheetSourceText && Object.keys(item.technicalSpecs || {}).length);
      const canUpdate = Boolean(existing && (hasCitedSpecs || hasCitedPrice && (item.sellingPrice != null || item.purchaseCost != null)));
      const extractedSpecs = { ...(existing?.technicalSpecs || {}), ...(item.technicalSpecs || {}) };
      if (category === 'Solar panel' && extractedSpecs.wp == null && Number(existing?.capacity ?? item.capacity) > 0) extractedSpecs.wp = existing?.capacity ?? item.capacity;
      const existingLabel = existing ? [existing.brand, existing.name, existing.dimension, existing.spec, existing.capacity && existing.unit ? `${existing.capacity} ${existing.unit}` : ''].filter(Boolean).join(' · ') : '';
      const identity = canUpdate
        ? `<div class="catalog-import-match"><strong>Matched inventory item</strong><p>${esc(existingLabel)}</p><small>${esc(item.matchReason || 'Check the exact model or SKU before selecting this update.')}</small><p>Name, warranty, and stock stay as they are. Choose separately whether to apply each price change.</p>${hasCitedPrice && (item.purchaseCost > 0 || item.sellingPrice != null) ? `<label class="catalog-import-price-update"><input type="checkbox" data-import-price-update="sellingPrice"><span>Update selling price to ₦<input type="number" min="0" step="0.01" data-import-price-value="sellingPrice" value="${item.purchaseCost > 0 ? Math.round(item.purchaseCost * 130) / 100 : item.sellingPrice}"><small>Current selling price ₦${Number(existing.price || 0).toLocaleString('en-NG')}</small><small>Price source: ${esc(item.priceSourceText)}</small></span></label>` : ''}${hasCitedPrice && item.purchaseCost != null ? `<label class="catalog-import-price-update"><input type="checkbox" data-import-price-update="purchaseCost"><span>Update purchase cost to ₦<input type="number" min="0" step="1" data-import-price-value="purchaseCost" value="${item.purchaseCost}"><small>Price source: ${esc(item.priceSourceText)}</small></span></label>` : ''}</div>`
        : `<div class="catalog-import-fields"><label>Category<select name="category-${index}" data-import-category>${categories.map(option => `<option ${option.toLowerCase() === item.category.toLowerCase() ? 'selected' : ''}>${esc(option)}</option>`).join('')}<option value="__custom__">Add custom category…</option></select></label><label>Brand<input name="brand-${index}" maxlength="80" value="${esc(item.brand)}"></label><label>Model / item name<input name="name-${index}" required maxlength="120" value="${esc(item.name)}"></label><label>Dimension / spec<input name="spec-${index}" maxlength="160" value="${esc(item.spec)}"></label><label>Capacity<input name="capacity-${index}" type="number" min="0" step="any" value="${item.capacity ?? ''}"></label><label>Unit<input name="unit-${index}" maxlength="20" value="${esc(item.unit)}"></label><label>Warranty (years)<input name="warranty-${index}" type="number" min="0" max="100" step="any" value="${item.warrantyYears ?? ''}"></label><label>Purchase cost (₦)<input name="cost-${index}" type="number" min="0" step="1" value="${item.purchaseCost ?? ''}"></label><label>Selling price (₦)<input name="price-${index}" type="number" min="0" step="0.01" value="${item.purchaseCost > 0 ? Math.round(item.purchaseCost * 130) / 100 : item.sellingPrice ?? ''}"></label></div>`;
      const checkboxText = canUpdate ? `Update matched item ${index + 1}` : item.duplicateId ? `Possible duplicate ${index + 1} — skipped` : `Add new item ${index + 1}`;
      const citations = [item.priceSourceText ? `Price list: ${item.priceSourceText}` : '', item.datasheetSourceText ? `Datasheet: ${item.datasheetSourceText}` : '', item.sourceText || 'Source location not identified. Verify against the original files.'].filter(Boolean);
      return `<article class="catalog-import-row" data-import-spec-category="${esc(category)}" data-update-id="${canUpdate ? esc(existing.id) : ''}" data-source-spec-fields="${esc(Object.keys(item.technicalSpecs || {}).join(','))}" data-price-source-text="${esc(item.priceSourceText || '')}" data-datasheet-source-text="${esc(item.datasheetSourceText || '')}"><header><label><input type="checkbox" name="include-${index}" ${item.duplicateId && !canUpdate ? 'disabled' : ''}><strong>${checkboxText}</strong></label><span class="catalog-confidence ${item.confidence < 0.65 ? 'low' : ''}">${Math.round(item.confidence * 100)}% confidence</span></header>${identity}${canUpdate || (window.SunwiseCatalogSpecs?.fieldsFor(category) || []).length ? `<div data-import-specs>${importTechnicalSpecsMarkup(category, extractedSpecs, index)}</div>` : ''}<p class="catalog-import-citation"><strong>Sources:</strong> ${citations.map(esc).join(' · ')}</p>${item.duplicateId && !canUpdate ? `<p class="notice">Possible match: ${esc(existingLabel || item.name)}. Sunwise could not safely update this existing item. It is skipped to avoid adding a duplicate.</p>` : ''}</article>`;
    }).join('') || '<div class="empty-state">No catalog items were confidently extracted. Try a clearer source file.</div>'}</div></form>`;
  }
  document.addEventListener('sunwise:open-catalog-import', openCatalogImportModal);
  document.addEventListener('change', event => {
    if (!event.target.matches('[data-import-category]')) return;
    const card = event.target.closest('.catalog-import-row');
    if (card) renderImportRowSpecs(card, event.target.value);
  });
  document.addEventListener('submit', async event => {
    if (event.target.id === 'catalog-import-form') {
      event.preventDefault(); const form = event.target, selectedFiles = [...form.elements.importFiles.files];
      const files = selectedFiles.map(file => ({ role: 'combined', file }));
      if (files.length > 8) { toast('Choose no more than 8 files at once.', true); return; }
      if (!files.length) { toast('Choose at least one file.', true); return; }
      if (files.reduce((sum, entry) => sum + entry.file.size, 0) > 64 * 1024 * 1024) { toast('Choose up to 64 MB total per import.', true); return; }
      if (selectedFiles.some(file => !/\.pdf$/i.test(file.name) && file.size > 24 * 1024 * 1024)) { toast('Split any image or document over 24 MB into smaller files.', true); return; }
      const button = document.querySelector('#modal-root button[form="catalog-import-form"]');
      if (form.importBusy) return;
      form.importBusy = true;
      if (button) button.disabled = true;
      form.elements.importFiles.disabled = true;
      if (form.elements.consent) form.elements.consent.disabled = true;
      const progress = form.querySelector('[role="status"]');
      const partialButton = form.querySelector('[data-review-partial-import]');
      if (partialButton) { partialButton.hidden = true; partialButton.onclick = null; }
      const report = message => { progress.textContent = message; };
      const finish = SunwiseFeedback.beginButton(button, 'Preparing preview…');
      try {
        if (form.elements.readerMode?.value === 'local') {
          const installerId = activeInstaller.id;
          const first = Number(form.elements.readerStart?.value || 1), last = Number(form.elements.readerEnd?.value || 0);
          if (!Number.isInteger(first) || first < 1 || !Number.isInteger(last) || (last && (last < first || last-first >= 10))) throw new Error('Select up to 10 consecutive pages.');
          const current = () => form.isConnected && installerId === activeInstaller?.id;
          let stop = false;
          const pause = document.createElement('button');
          pause.type = 'button';
          pause.className = 'button-secondary';
          pause.textContent = 'Review after this page';
          pause.onclick = () => { stop = true; pause.disabled = true; pause.textContent = 'Finishing this page…'; };
          if (selectedFiles.length > 1 || form.elements.readerStart) progress.after(pause);
          const controls = [...form.querySelectorAll('[data-csv-map] input, [data-csv-map] select')];
          controls.forEach(field => { field.disabled = true; });
          let scan;
          try {
            scan = await window.SunwiseReader.read(selectedFiles, report, current, first, last, () => stop);
          } finally {
            pause.remove();
            controls.forEach(field => { field.disabled = false; });
          }
          if (current()) showReadPrices(scan,installerId);
          return;
        }
        const csv = supplierCsv(selectedFiles) && !form.elements.csvAI?.checked ? mappedPrices(form) : null;
        if (csv) { await previewSupplierCsv(csv, form); return; }
        if (form.dataset?.ai !== 'true') throw new Error('Choose only images and PDFs or only CSV files to import without AI.');
        if (!form.elements.consent.checked) { report('Confirm the AI data notice to continue.'); return; }
        const result = await previewCatalogSelection(form, selectedFiles, report);
        if (!form.isConnected) return;
        if (!result.items.length) throw new Error(result.skipped.join(' ') || 'No items were extracted. Try on-device reading for price lists.');
        showCatalogPreview(result);
      } catch (error) {
        if (!form.isConnected) return;
        const batch = form.batchProgress;
        const pending = batch?.pdfs.find(pdf => !pdf.complete);
        const resume = batch && (batch.otherResults.length > 0 || batch.pdfs.some(pdf => pdf.start > 0));
        const next = batch?.groups[batch.otherResults.length];
        const target = next ? next.map(file => file.name).join(', ') : pending ? `${pending.file.name} at page ${pending.start + 1}` : '';
        report(resume ? `${error.message} Retry in this window to resume ${target}.` : error.message);
        const completed = batch && completedCatalogPreview(batch);
        if (partialButton && completed?.items.length) {
          partialButton.hidden = false;
          partialButton.onclick = () => {
            if (form.isConnected && !form.importBusy && batch.installerId === activeInstaller?.id) {
              partialButton.hidden = true;
              showCatalogPreview(completed, `Import paused at ${target || 'the next unread file'}.`);
            }
          };
        }
      } finally {
        finish();
        form.importBusy = false;
        form.elements.importFiles.disabled = false;
        if (form.elements.consent) form.elements.consent.disabled = false;
        if (button) button.disabled = false;
        if (!form.isConnected) report('Preview finished. You can choose another file or prepare this selection again.');
      }
    }
    if (event.target.id === 'catalog-import-review-form') {
      event.preventDefault(); const form = event.target, cards = [...form.querySelectorAll('.catalog-import-row')], selected = [], updates = [];
      for (let index = 0; index < cards.length; index++) {
        if (!form.elements[`include-${index}`]?.checked) continue;
        const read = name => String(form.elements[`${name}-${index}`]?.value || '').trim();
        let category = read('category') || cards[index].dataset.importSpecCategory || '';
        if (category === '__custom__') {
          category = prompt('Enter a category name for this item:')?.trim() || ''; if (!category) continue;
          const selector = cards[index].querySelector('[data-import-category]'), option = selector?.querySelector('[value="__custom__"]');
          if (option) { option.value = category; option.textContent = category; selector.value = category; }
          renderImportRowSpecs(cards[index], category);
          const recognized = window.SunwiseCatalogValidation?.sizingCategory(category);
          if (recognized && cards[index].querySelector('.catalog-import-specs')) { cards[index].querySelector('.catalog-import-specs').open = true; toast(`Complete the ${recognized} datasheet fields, then save the import again.`, true); return; }
        }
        const row = cards[index], updateId = row.dataset.updateId || '';
        const name = read('name'); if (!updateId && !name) { toast('Every selected item needs a model or item name.', true); return; }
        const canonicalCategory = window.SunwiseCatalogValidation?.sizingCategory(category) || category;
        const technicalSpecs = row._technicalSpecDraft?.[canonicalCategory] || importRowSpecs(row);
        if (updateId) {
          const existing = db.catalog.find(item => item.id === updateId);
          const existingCategory = window.SunwiseCatalogValidation?.sizingCategory(existing?.category) || existing?.category;
          if (!existing || existingCategory !== canonicalCategory) { toast('The matched inventory item changed. Close this preview and prepare it again.', true); return; }
          const sourceFields = String(row.dataset.sourceSpecFields || '').split(',').filter(Boolean);
          const priceUpdates = {};
          for (const [field, property] of [['sellingPrice', 'price'], ['purchaseCost', 'cost']]) {
            if (!row.querySelector(`[data-import-price-update="${field}"]`)?.checked) continue;
            const raw = String(row.querySelector(`[data-import-price-value="${field}"]`)?.value || '').trim(), value = Number(raw);
            if (!raw || !Number.isFinite(value) || value < 0 || !row.dataset.priceSourceText) { toast(`${existing.name}: check the price and its source before applying it.`, true); return; }
            priceUpdates[property] = value;
          }
          if (!sourceFields.length && !Object.keys(priceUpdates).length) { toast('Select a cited price update or choose an item with datasheet values.', true); return; }
          let validatedSpecs = null;
          if (sourceFields.length) {
            const mergedSpecs = { ...(existing.technicalSpecs || {}), ...technicalSpecs };
            const partialValidation = window.SunwiseCatalogSpecs.normalize(canonicalCategory, mergedSpecs);
            if (partialValidation.invalid.length) {
              const details = row.querySelector('.catalog-import-specs'); if (details) details.open = true;
              const field = partialValidation.invalid[0];
              row.querySelector(`[data-import-spec-field="${CSS.escape(field)}"]`)?.focus();
              toast(`${existing.name}: correct the highlighted datasheet value before applying this update.`, true); return;
            }
            validatedSpecs = partialValidation.specs;
          }
          updates.push({ id: existing.id, technicalSpecs: validatedSpecs, ...priceUpdates, datasheetSourceText: row.dataset.datasheetSourceText || '', priceSourceText: row.dataset.priceSourceText || '' });
          continue;
        }
        const validation = window.SunwiseCatalogValidation.validateCatalogItem({ category: canonicalCategory, technicalSpecs });
        if (!validation.valid) {
          const details = row.querySelector('.catalog-import-specs'); if (details) details.open = true;
          const firstMissing = validation.missing[0], firstInvalid = validation.invalid[0];
          row.querySelector(`[data-import-spec-field="${CSS.escape(firstMissing || firstInvalid || '')}"]`)?.focus();
          const issue = validation.missing.length ? `Missing: ${validation.missing.join(', ')}.` : `Invalid: ${validation.invalid.join(', ')}.`;
          toast(`${name}: complete valid datasheet specifications before saving this ${canonicalCategory}. ${issue}`, true); return;
        }
        selected.push({ category: canonicalCategory, brand: read('brand'), name, spec: read('spec'), capacity: read('capacity') ? Number(read('capacity')) : null, unit: read('unit'), warrantyYears: read('warranty') ? Number(read('warranty')) : null, cost: read('cost') ? Number(read('cost')) : 0, price: read('price') ? Number(read('price')) : 0, technicalSpecs: validation.specs, stock: 'In stock', icon: '▦', importSource: form.dataset.sourceName, datasheetSourceText: row.dataset.datasheetSourceText || '', priceSourceText: row.dataset.priceSourceText || '' });
      }
      if (!selected.length && !updates.length) { toast('Select at least one item to add or update.', true); return; }
      const existingCategories = allEquipmentCategories().map(value => value.toLowerCase());
      for (const item of selected) if (!existingCategories.includes(item.category.toLowerCase())) db.customCategories = [...normalizeCustomCategories(db.customCategories), item.category];
      for (const update of updates) {
        const existing = db.catalog.find(item => item.id === update.id);
        if (!existing) continue;
        if (update.technicalSpecs) existing.technicalSpecs = { ...(existing.technicalSpecs || {}), ...update.technicalSpecs };
        if (update.price !== undefined) existing.price = update.price;
        if (update.cost !== undefined) existing.cost = update.cost;
        if (update.datasheetSourceText) { existing.datasheetSource = form.dataset.sourceName; existing.datasheetSourceText = update.datasheetSourceText; }
        if (update.priceSourceText) { existing.priceSource = form.dataset.sourceName; existing.priceSourceText = update.priceSourceText; }
      }
      db.catalog.push(...selected.map(item => ({ id: `eq-${crypto.randomUUID()}`, ...item })));
      const summary = [updates.length ? `${updates.length} item${updates.length === 1 ? '' : 's'} updated` : '', selected.length ? `${selected.length} new item${selected.length === 1 ? '' : 's'} added` : ''].filter(Boolean).join(' and ');
      const saveButton = document.querySelector('#modal-root button[form="catalog-import-review-form"]');
      if (saveButton) saveButton.disabled = true;
      const saved = await saveState(`${summary}.`);
      if (saveButton?.isConnected) saveButton.disabled = false;
      if (!saved) return;
      closeModal(); setView('catalog');
    }
  });

  function closeCopilotPanel() { el('#sunwise-copilot-overlay')?.remove(); }
  function openCopilot() {
    closeCopilotPanel();
    copilotMessages = []; copilotSurveyDrafts = []; copilotActions = []; copilotProjectId = detailProjectId && findProject(detailProjectId) ? detailProjectId : '';
    document.body.insertAdjacentHTML('beforeend', `<div class="modal-backdrop sunwise-copilot-overlay" id="sunwise-copilot-overlay"><section class="modal wide copilot-modal" role="dialog" aria-modal="true" aria-labelledby="sunwise-copilot-title"><div class="modal-head"><div><h2 id="sunwise-copilot-title">Sunwise AI copilot</h2><p>Your ongoing installer workspace conversation. You review every suggested change.</p></div><button class="modal-close" type="button" data-action="close-copilot" aria-label="Close help">×</button></div><div class="modal-body"><div id="copilot-gate" class="copilot-disclosure" hidden><strong>One-time AI data agreement</strong><p>Your messages and the selected project's name, status, basic survey, inventory items and customer-facing prices may be sent to the configured AI provider. Chat messages are saved to this installer account so you can continue later. We don't include account email or phone, internal costs, government IDs, payment details, or journal photos. Anything you type is sent as written, so don't include sensitive details. You can delete the saved chat and withdraw consent at any time.</p><button class="button-primary" type="button" data-action="accept-copilot-consent">Accept and continue</button></div><div id="copilot-unavailable" class="notice" hidden>AI assistance is not configured on this server yet. Workspace navigation and account settings remain available from their usual controls.</div><div id="copilot-thread" class="copilot-thread" aria-live="polite"></div><div id="copilot-survey-drafts" class="copilot-survey-drafts" aria-live="polite"></div><button id="copilot-survey-launch" class="button-secondary" type="button" data-action="open-copilot-survey-notes" hidden>Prepare a survey draft from notes</button><form id="copilot-survey-form" class="copilot-survey-form" hidden><label for="copilot-survey-notes">Paste survey notes</label><textarea id="copilot-survey-notes" name="notes" maxlength="3000" required placeholder="For example: Two freezers, each 180 W, used 8 hours daily and needed for 5 hours during outages."></textarea><small>Submitting sends the notes to AI for extraction. Leave out customer names, phone numbers, email addresses and street addresses; enter those directly in the project form. The raw notes are not saved; the extracted draft is kept for 7 days. Unknown appliance values stay blank for your review.</small><div class="copilot-survey-form-actions"><button class="button-quiet" type="button" data-action="cancel-copilot-survey-notes">Back to chat</button><button class="button-primary" type="submit">Prepare draft</button></div></form><form id="copilot-chat-form" hidden><label for="copilot-prompt">Message Sunwise</label><textarea id="copilot-prompt" name="prompt" maxlength="2000" required placeholder="For example: Update the quotation for the project I'm viewing"></textarea><button class="button-primary" type="submit">Send message</button></form></div><div class="modal-foot"><button class="button-quiet" type="button" data-action="close-copilot">Close</button><button class="button-quiet copilot-revoke" type="button" data-action="revoke-copilot-consent" hidden>Delete chat &amp; withdraw consent</button></div></section></div>`);
    const status = el('#copilot-thread'); if (status) status.innerHTML = '<p class="muted">Loading your private chat…</p>';
    fetch('/api/copilot/status', { credentials: 'same-origin', cache: 'no-store' }).then(async response => {
      const state = await response.json(); if (!response.ok) throw new Error(state.error || 'Could not load your copilot session.');
      copilotConfigured = Boolean(state.configured); copilotConsentAccepted = Boolean(state.consentAccepted); copilotMessages = Array.isArray(state.messages) ? state.messages : []; copilotSurveyDrafts = Array.isArray(state.surveyDrafts) ? state.surveyDrafts : [];
      el('#copilot-gate').hidden = copilotConsentAccepted;
      el('#copilot-chat-form').hidden = !copilotConsentAccepted || !copilotConfigured;
      el('#copilot-survey-launch').hidden = !copilotConsentAccepted || !copilotConfigured;
      el('#copilot-unavailable').hidden = copilotConfigured;
      el('.copilot-revoke').hidden = !copilotConsentAccepted;
      renderCopilotSurveyDrafts();
      if (!copilotConsentAccepted) { el('#copilot-thread').innerHTML = '<p class="muted">Accept the agreement to start a chat. You will only be asked once for this installer account.</p>'; }
      else if (!copilotMessages.length) { copilotMessages.push({ role: 'assistant', content: 'Hi! I can guide you through Sunwise, open account settings, help with a project quotation, or prepare an invoice for your review.' }); renderCopilotThread(); }
      else renderCopilotThread();
      if (copilotConfigured && copilotConsentAccepted) el('#copilot-prompt')?.focus();
    }).catch(error => { const root = el('#copilot-thread'); if (root) root.textContent = error.message; });
  }
  function renderCopilotThread() {
    const root = el('#copilot-thread'); if (!root) return;
    root.innerHTML = copilotMessages.map((message, index) => `<div class="copilot-message ${message.role === 'user' ? 'user' : 'assistant'}"><div class="copilot-message-byline"><strong>${message.role === 'user' ? 'You' : 'Sunwise'}</strong>${message.createdAt && Number.isFinite(Date.parse(message.createdAt)) ? `<time>${esc(new Date(message.createdAt).toLocaleString())}</time>` : ''}</div><p>${esc(message.content)}</p>${message.role === 'assistant' && message.actions?.length ? `<div class="copilot-actions">${message.actions.map((action, actionIndex) => `<button type="button" class="button-secondary" data-action="run-copilot-action" data-message-index="${index}" data-action-index="${actionIndex}">${esc(action.label || action.type)}</button>`).join('')}</div>` : ''}</div>`).join('');
    root.scrollTop = root.scrollHeight;
  }
  function renderCopilotSurveyDrafts() {
    const root = el('#copilot-survey-drafts');
    if (!root) return;
    const drafts = copilotSurveyDrafts.filter(item => item && typeof item.id === 'string');
    root.innerHTML = drafts.length ? `<section class="copilot-survey-draft-list"><h3>Saved survey drafts</h3>${drafts.map(draft => `<article class="copilot-survey-draft"><div><strong>${esc(draft.projectName || 'Survey draft')}</strong><small>${draft.createdAt && Number.isFinite(Date.parse(draft.createdAt)) ? `Prepared ${esc(new Date(draft.createdAt).toLocaleDateString())} · expires after 7 days` : 'Review required'}</small>${draft.missing?.length ? `<small>Still needed: ${esc(draft.missing.join(', '))}</small>` : ''}</div><button type="button" class="button-secondary" data-action="review-copilot-survey-draft" data-id="${esc(draft.id)}">Review in new project</button></article>`).join('')}</section>` : '';
  }
  async function openCopilotSurveyDraft(id, button) {
    if (!/^[0-9a-f-]{36}$/i.test(String(id || ''))) { toast('This survey draft link is invalid.', true); return; }
    if (button) button.disabled = true;
    const finish = button ? SunwiseFeedback.beginButton(button, 'Loading draft…') : () => {};
    try {
      const response = await fetch(`/api/copilot/survey-drafts/${encodeURIComponent(id)}`, { credentials: 'same-origin', cache: 'no-store' });
      const result = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(result.error || 'This survey draft is unavailable.');
      if (!result.draft || !Array.isArray(result.draft.appliances)) throw new Error('The survey draft is incomplete. Prepare another draft from your notes.');
      closeCopilotPanel();
      if (typeof newProjectModal !== 'function') throw new Error('The project survey form could not be opened.');
      newProjectModal();
      requestAnimationFrame(() => {
        const form = document.querySelector('#new-project-form');
        if (!form) { toast('The project survey form could not be opened.', true); return; }
        const draft = result.draft;
        const wattageDefaults = Array.isArray(result.wattageDefaults) ? result.wattageDefaults : [];
        const setValue = (name, value) => { if (value != null && form.elements[name]) form.elements[name].value = value; };
        setValue('name', draft.projectName);
        setValue('city', draft.city);
        setValue('type', draft.type);
        const backupWindow = draft.backupWindow;
        const hasBackupWindow = Number.isInteger(backupWindow?.start) && backupWindow.start >= 0 && backupWindow.start <= 23
          && Number.isInteger(backupWindow?.end) && backupWindow.end >= 0 && backupWindow.end <= 24;
        if (hasBackupWindow && form.elements.backupStart && form.elements.backupEnd) {
          form.elements.backupStart.value = String(backupWindow.start);
          form.elements.backupEnd.value = String(backupWindow.end);
          form.dataset.backupWindowCustomized = 'true';
        }
        if (draft.state && form.elements.state) {
          const option = [...form.elements.state.options].find(entry => entry.value.toLocaleLowerCase() === draft.state.toLocaleLowerCase());
          if (option) form.elements.state.value = option.value;
        }
        const list = form.querySelector('.appliance-list');
        if (list && typeof applianceRow === 'function') {
          list.innerHTML = draft.appliances.length ? draft.appliances.map((item, index) => applianceRow({
            name: item.name, qty: item.qty ?? '', watts: item.watts ?? '', hours: item.hoursPerDay ?? '', backupHours: item.backupHours ?? ''
          }, index)).join('') : applianceRow({ name: '', qty: '', watts: '', hours: '', backupHours: '' }, 0);
        }
        form.dataset.copilotSurveyDraft = 'true';
        const notice = document.createElement('div');
        notice.className = 'notice copilot-survey-review-notice';
        const priorWattageText = wattageDefaults.length
          ? ` Historical wattage suggestions: ${wattageDefaults.map(item => `${item.applianceName}: ${item.watts} W from ${item.sourceProjectName}`).join('; ')}. Verify each value against this installation.`
          : '';
        notice.textContent = `AI extracted only stated survey facts. Customer name, phone, address, and missing appliance values are left for you to complete.${priorWattageText} ${hasBackupWindow ? 'Confirm the extracted backup start and end times in the survey.' : 'No backup window was stated; set or confirm the start and end times before relying on the estimate.'} Review every field and sizing assumption; nothing is saved until you submit this project form.`;
        form.prepend(notice);
        const complete = draft.appliances.length > 0 && draft.appliances.every(item => item.qty !== null && item.watts !== null && item.hoursPerDay !== null && item.backupHours !== null);
        if (complete && typeof updateSizing === 'function') updateSizing();
        else {
          const preview = form.querySelector('#sizing-preview');
          if (preview) preview.innerHTML = '<div class="notice">Complete each appliance row before reviewing the system estimate.</div>';
        }
      });
    } catch (error) { toast(error.message || 'Could not open this survey draft.', true); }
    finally { finish(); if (button?.isConnected) button.disabled = false; }
  }
  function reviewCopilotQuoteProposal(proposal) {
    pendingCopilotQuoteProposal = proposal;
    const rows = proposal.items.map(item => `<li><span>${esc(item.label)} × ${Number(item.qty)}</span><strong>${money((Number(item.qty) || 0) * (Number(item.price) || 0))}</strong></li>`).join('');
    showModal('Review prepared quote', `Draft proposal for ${proposal.projectName}. No changes are saved yet.`, `<div class="copilot-quote-proposal"><ul>${rows}</ul><p class="copilot-proposal-total"><span>Proposed total</span><strong>${money(proposal.total)}</strong></p><div class="notice">Sunwise prepared this from your inventory selling prices. Review every line in the quotation editor. Saving there updates the quote; opening the editor alone does not.</div></div>`, `<button class="button-quiet" data-action="close-modal">Cancel</button><button class="button-primary" data-action="use-copilot-quote-proposal">Review in quote editor</button>`, true);
  }
  function reviewWhatsAppInvoiceProposal(proposal) {
    if (!proposal || proposal.kind !== 'invoice_draft' || !/^[A-Za-z0-9._-]{1,160}$/.test(String(proposal.projectId || ''))
      || !['full', 'staged'].includes(proposal.invoiceKind) || !Number.isFinite(Number(proposal.amount)) || Number(proposal.amount) <= 0
      || !Number.isFinite(Number(proposal.total)) || !Number.isFinite(Number(proposal.remaining))
      || (proposal.invoiceKind === 'staged' && typeof proposal.stage !== 'string')) {
      toast('This invoice draft is incomplete. Ask Sunwise to prepare it again.', true); return;
    }
    pendingWhatsAppInvoiceProposal = proposal;
    const stage = proposal.invoiceKind === 'staged' ? proposal.stage : 'Full approved quotation';
    const dueDate = proposal.dueDate ? `<li><span>Due date</span><strong>${esc(proposal.dueDate)}</strong></li>` : '';
    showModal('Review invoice draft', `Draft for ${esc(proposal.projectName || 'this project')}. Nothing has been issued or sent.`, `<div class="copilot-quote-proposal"><ul><li><span>Invoice type</span><strong>${esc(proposal.invoiceKind === 'full' ? 'Full project invoice' : 'Staged invoice')}</strong></li><li><span>Stage / description</span><strong>${esc(stage)}</strong></li><li><span>Amount</span><strong>${money(proposal.amount)}</strong></li>${proposal.invoiceKind === 'staged' ? `<li><span>Remaining quote value</span><strong>${money(proposal.remaining)}</strong></li>` : ''}${dueDate}</ul><div class="notice">Review the project and amount in the existing invoice form. This proposal expires after 15 minutes. Opening the form does not create an invoice; you must submit it yourself.</div></div>`, '<button class="button-quiet" data-action="close-modal">Cancel</button><button class="button-primary" data-action="continue-whatsapp-invoice-proposal">Continue to invoice form</button>', true);
  }
  function reviewCopilotProfileProposal(proposal) {
    const labels = { email: 'Account email', phone: 'Business phone', name: 'Installer name', businessName: 'Business name', serviceArea: 'Service area', address: 'Business address' };
    if (!proposal || proposal.kind !== 'profile_change' || !labels[proposal.field] || typeof proposal.value !== 'string') { toast('This profile suggestion is incomplete. Ask Sunwise to prepare it again.', true); return; }
    pendingCopilotProfileProposal = proposal;
    const verificationNote = ['email', 'phone'].includes(proposal.field)
      ? 'The new contact remains unverified and will not become active until you enter the one-time code sent to it.'
      : 'This suggestion will be applied through your account settings. Business details locked by verification still require the settings Save button.';
    showModal('Review profile change', `Sunwise suggests changing ${labels[proposal.field]} to this value.`, `<div class="notice"><strong>${esc(labels[proposal.field])}</strong><p><code>${esc(proposal.value)}</code></p><p>${esc(verificationNote)}</p><p>Nothing is changed until you choose Apply suggested change.</p></div>`, '<button class="button-quiet" data-action="close-modal">Cancel</button><button class="button-primary" data-action="use-copilot-profile-proposal">Apply suggested change</button>', true);
  }
  function reviewCopilotInventoryProposal(proposal) {
    const item = proposal?.item;
    if (!item || !['Inverter', 'Battery', 'Solar panel', 'Accessories', 'Cable', 'Controller', 'Protection', 'Other'].includes(item.category) || typeof item.name !== 'string') {
      toast('This inventory suggestion is incomplete. Ask Sunwise to prepare it again.', true); return;
    }
    pendingCopilotInventoryProposal = item;
    const rows = [
      ['Category', item.category], ['Brand / supplier', item.brand], ['Model / component', item.name],
      ['Technical details', item.spec], ['Size / rating', item.dimension],
      ['Capacity', item.capacity == null ? null : `${item.capacity} ${item.unit || ''}`],
      ['Manufacturer warranty', item.warrantyYears == null ? null : `${item.warrantyYears} years`],
      ['Selling price', item.price == null ? null : money(item.price)], ['Availability', item.stock || 'On order']
    ].map(([label, value]) => `<li><span>${esc(label)}</span><strong>${value == null || value === '' ? 'Not provided' : esc(value)}</strong></li>`).join('');
    showModal('Review inventory suggestion', 'Prepared from your WhatsApp message. Confirm the details in the inventory form before saving.', `<div class="copilot-quote-proposal"><ul>${rows}</ul><div class="notice">This draft does not include private purchase cost or manufacturer datasheet verification. Nothing has been added yet. Check the item, complete any missing required fields, then save it yourself.</div></div>`, '<button class="button-quiet" data-action="close-modal">Cancel</button><button class="button-primary" data-action="use-copilot-inventory-proposal">Review in inventory</button>', true);
  }
  function reviewCopilotInventoryChangeProposal(proposal) {
    const labels = { brand: 'Brand / supplier', name: 'Model / item name', spec: 'Technical details', dimension: 'Size / rating', capacity: 'Capacity', unit: 'Capacity unit', warrantyYears: 'Manufacturer warranty', price: 'Selling price', stock: 'Availability' };
    if (!proposal || proposal.kind !== 'inventory_change' || !/^[A-Za-z0-9._-]{1,160}$/.test(String(proposal.catalogId || '')) || !proposal.current || !proposal.changes || !Object.keys(proposal.changes).length) {
      toast('This inventory change is incomplete. Ask Sunwise to prepare it again.', true); return;
    }
    pendingCopilotInventoryChangeProposal = proposal;
    const display = (field, value) => {
      if (value == null || value === '') return 'Not set';
      if (field === 'price') return money(value);
      if (field === 'warrantyYears') return `${value} years`;
      return String(value);
    };
    const rows = Object.entries(proposal.changes).filter(([field]) => Object.hasOwn(labels, field)).map(([field, value]) =>
      `<li><span>${esc(labels[field])}<small>${esc(display(field, proposal.current[field]))} →</small></span><strong>${esc(display(field, value))}</strong></li>`).join('');
    if (!rows) { pendingCopilotInventoryChangeProposal = null; toast('This inventory change has no reviewable fields.', true); return; }
    showModal('Review inventory changes', `Sunwise prepared changes for ${esc(proposal.itemName || 'this inventory item')}. Nothing is saved yet.`, `<div class="copilot-quote-proposal"><ul>${rows}</ul><div class="notice">Review the proposed values in the inventory form. Purchase cost is not included. Saving the form is still required to update inventory.</div></div>`, '<button class="button-quiet" data-action="close-modal">Cancel</button><button class="button-primary" data-action="use-copilot-inventory-change-proposal">Review in inventory</button>', true);
  }
  function reviewCopilotInventoryDeleteProposal(proposal) {
    if (!proposal || proposal.kind !== 'inventory_delete' || !/^[A-Za-z0-9._-]{1,160}$/.test(String(proposal.catalogId || '')) || typeof proposal.itemName !== 'string') {
      toast('This inventory removal request is incomplete. Ask Sunwise to prepare it again.', true); return;
    }
    pendingCopilotInventoryDeleteProposal = proposal;
    showModal('Review inventory removal', `WhatsApp requested removal of ${esc(proposal.itemName)}.`, `<div class="notice"><strong>${esc(proposal.category || 'Inventory item')}</strong><p>This only opens Sunwise’s existing delete confirmation. Nothing has been removed. Existing quote and invoice lines keep their saved details.</p></div>`, '<button class="button-quiet" data-action="close-modal">Cancel</button><button class="button-primary" data-action="use-copilot-inventory-delete-proposal">Open delete confirmation</button>', true);
  }
  async function runWhatsAppCommandAction(messageId, action) {
    if (!/^[A-Za-z0-9._-]{8,200}$/.test(String(messageId || '')) || !action || action.channel !== 'whatsapp') {
      toast('This WhatsApp suggestion is invalid. Refresh the inbox and try again.', true);
      return;
    }
    if (['prepare_quote_change', 'prepare_profile_change', 'prepare_inventory_item', 'prepare_inventory_change', 'prepare_inventory_delete', 'prepare_invoice'].includes(action.type)) {
      closeCopilotPanel(); closeModal();
      try {
        const response = await fetch(`/api/whatsapp/inbox/${encodeURIComponent(messageId)}/command-proposals/redeem`, {
          method: 'POST', credentials: 'same-origin', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({})
        });
        const result = await response.json();
        if (!response.ok) throw new Error(result.error || 'This WhatsApp suggestion is unavailable.');
        if (result.kind === 'quote_change') reviewCopilotQuoteProposal(result);
        else if (result.kind === 'invoice_draft') reviewWhatsAppInvoiceProposal(result);
        else if (result.kind === 'profile_change') reviewCopilotProfileProposal(result);
        else if (result.kind === 'inventory_item') reviewCopilotInventoryProposal(result);
        else if (result.kind === 'inventory_change') reviewCopilotInventoryChangeProposal(result);
        else if (result.kind === 'inventory_delete') reviewCopilotInventoryDeleteProposal(result);
        else throw new Error('This WhatsApp suggestion is incomplete.');
      } catch (error) { toast(error.message || 'Could not open this review step.', true); }
      return;
    }
    closeCopilotPanel(); closeModal();
    if (action.type === 'navigate') setView(action.view);
    else if (action.type === 'new_project') newProjectModal();
    else if (action.type === 'catalog_import') { setView('catalog'); openCatalogImportModal(); }
    else if (action.type === 'open_datasheet_lookup') {
      const item = (Array.isArray(db.catalog) ? db.catalog : []).find(entry => entry.id === action.catalogId);
      if (!item) { toast('That inventory item is no longer available. Refresh the inventory and try again.', true); return; }
      setView('catalog');
      addEquipmentModal(item.id);
      requestAnimationFrame(() => {
        const details = document.querySelector('#equipment-form .equipment-technical-specs');
        if (details) { details.open = true; details.scrollIntoView({ block: 'center', behavior: 'smooth' }); }
        document.querySelector('#equipment-form [data-datasheet-consent]')?.focus({ preventScroll: true });
      });
    }
    else if (action.type === 'account_settings') openAccountSettings();
    else if (['open_project', 'invoice_project', 'open_journal', 'edit_quote'].includes(action.type)) {
      const project = findProject(action.projectId);
      if (!project) { toast('That project is no longer available. Refresh the workspace and try again.', true); return; }
      if (action.type === 'edit_quote') {
        const invoice = activeInvoices().find(item => item.projectId === project.id && !item.replacedBy && !item.closedAt);
        if (invoice) reviseInvoiceModal(invoice.id); else editQuoteModal(project.id);
        return;
      }
      openProject(project.id);
      if (action.type === 'open_journal') { detailTab = 'journal'; renderProjectModal(project); }
      if (action.type === 'invoice_project') {
        closeModal();
        if (typeof invoiceChoiceModal === 'function') invoiceChoiceModal(project);
        else toast('Open Invoices to prepare a draft invoice.');
      }
    }
  }
  window.runSunwiseWhatsAppCommandAction = runWhatsAppCommandAction;
  document.addEventListener('click', event => {
    if (!event.target.closest('[data-action="continue-whatsapp-invoice-proposal"]')) return;
    const proposal = pendingWhatsAppInvoiceProposal;
    pendingWhatsAppInvoiceProposal = null;
    if (!proposal) { toast('This invoice draft is no longer available. Ask Sunwise to prepare it again.', true); return; }
    const project = findProject(proposal.projectId);
    if (!project) { closeModal(); toast('That project is no longer available. Refresh Projects and prepare the invoice again.', true); return; }
    closeModal();
    if (proposal.invoiceKind === 'full') {
      if (typeof invoiceChoiceModal === 'function') invoiceChoiceModal(project);
      else toast('Open Invoices to prepare the full invoice.', true);
      return;
    }
    if (typeof stagedInvoiceModal !== 'function') { toast('The staged invoice form is unavailable. Open Invoices and prepare it manually.', true); return; }
    stagedInvoiceModal(project.id, false);
    const form = el('#staged-invoice-form');
    if (!form) return;
    form.elements.stage.value = proposal.stage;
    form.elements.amount.value = String(proposal.amount);
    if (proposal.dueDate) form.elements.due.value = proposal.dueDate;
  });
  document.addEventListener('click', event => {
    if (event.target.closest('[data-action="open-sunwise-copilot"]')) { openCopilot(); return; }
    if (event.target.id === 'sunwise-copilot-overlay') { closeCopilotPanel(); return; }
    if (event.target.closest('[data-action="close-copilot"]')) { closeCopilotPanel(); return; }
    if (event.target.closest('[data-action="open-copilot-survey-notes"]')) {
      el('#copilot-chat-form').hidden = true;
      el('#copilot-survey-form').hidden = false;
      el('#copilot-survey-notes')?.focus();
      return;
    }
    if (event.target.closest('[data-action="cancel-copilot-survey-notes"]')) {
      el('#copilot-survey-form').hidden = true;
      el('#copilot-chat-form').hidden = !copilotConfigured || !copilotConsentAccepted;
      el('#copilot-prompt')?.focus();
      return;
    }
    const surveyDraftReview = event.target.closest('[data-action="review-copilot-survey-draft"]');
    if (surveyDraftReview) { openCopilotSurveyDraft(surveyDraftReview.dataset.id, surveyDraftReview); return; }
    const acceptConsent = event.target.closest('[data-action="accept-copilot-consent"]');
    if (acceptConsent) {
      acceptConsent.disabled = true;
      fetch('/api/copilot/consent', { method: 'POST', credentials: 'same-origin', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ accepted: true }) }).then(async response => { const result = await response.json(); if (!response.ok) throw new Error(result.error || 'Could not save your choice.'); copilotConsentAccepted = true; el('#copilot-gate').hidden = true; el('#copilot-chat-form').hidden = !copilotConfigured; el('#copilot-survey-launch').hidden = !copilotConfigured; el('.copilot-revoke').hidden = false; copilotMessages = []; copilotSurveyDrafts = []; copilotMessages.push({ role: 'assistant', content: 'Hi! I can guide you through Sunwise, open account settings, help with a project quotation, or prepare an invoice for your review.' }); renderCopilotThread(); renderCopilotSurveyDrafts(); el('#copilot-prompt')?.focus(); }).catch(error => toast(error.message, true)).finally(() => { if (acceptConsent.isConnected) acceptConsent.disabled = false; });
      return;
    }
    const revokeConsent = event.target.closest('[data-action="revoke-copilot-consent"]');
    if (revokeConsent) {
      revokeConsent.disabled = true;
      fetch('/api/copilot/consent', { method: 'POST', credentials: 'same-origin', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ accepted: false }) }).then(async response => { const result = await response.json(); if (!response.ok) throw new Error(result.error || 'Could not delete the chat.'); copilotConsentAccepted = false; copilotMessages = []; copilotSurveyDrafts = []; el('#copilot-gate').hidden = false; el('#copilot-chat-form').hidden = true; el('#copilot-survey-launch').hidden = true; el('#copilot-survey-form').hidden = true; el('#copilot-survey-drafts').innerHTML = ''; el('#copilot-thread').innerHTML = '<p class="muted">Your saved chat was deleted and consent withdrawn.</p>'; el('.copilot-revoke').hidden = true; }).catch(error => toast(error.message, true)).finally(() => { if (revokeConsent.isConnected) revokeConsent.disabled = false; });
      return;
    }
    const actionButton = event.target.closest('[data-action="run-copilot-action"]'); if (!actionButton) return;
    const action = copilotMessages[Number(actionButton.dataset.messageIndex)]?.actions?.[Number(actionButton.dataset.actionIndex)]; if (!action) return;
    if (action.channel === 'whatsapp') { runWhatsAppCommandAction(actionButton.dataset.messageId, action); return; }
    if (action.type === 'prepare_quote_change') {
      closeCopilotPanel(); closeModal();
      fetch('/api/copilot/proposals/redeem', { method: 'POST', credentials: 'same-origin', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ proposalId: action.proposalId }) })
        .then(async response => { const result = await response.json(); if (!response.ok) throw new Error(result.error || 'This quote proposal is unavailable.'); reviewCopilotQuoteProposal(result); })
        .catch(error => toast(error.message, true));
      return;
    }
    if (action.type === 'prepare_profile_change') {
      closeCopilotPanel(); closeModal();
      fetch('/api/copilot/proposals/redeem', { method: 'POST', credentials: 'same-origin', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ proposalId: action.proposalId }) })
        .then(async response => { const result = await response.json(); if (!response.ok) throw new Error(result.error || 'This profile suggestion is unavailable.'); reviewCopilotProfileProposal(result); })
        .catch(error => toast(error.message, true));
      return;
    }
    closeCopilotPanel(); closeModal();
    if (action.type === 'navigate') setView(action.view);
    else if (action.type === 'new_project') newProjectModal();
    else if (action.type === 'catalog_import') { setView('catalog'); openCatalogImportModal(); }
    else if (action.type === 'account_settings') openAccountSettings();
    else {
      const project = findProject(action.projectId); if (!project) { toast('That project is no longer available. Refresh the workspace and try again.', true); return; }
      if (action.type === 'edit_quote') { if (activeInvoices().some(invoice => invoice.projectId === project.id && !invoice.replacedBy && !invoice.closedAt)) { const invoice = activeInvoices().find(item => item.projectId === project.id && !item.replacedBy && !item.closedAt); reviseInvoiceModal(invoice.id); } else editQuoteModal(project.id); return; }
      openProject(project.id);
      if (action.type === 'open_journal') { detailTab = 'journal'; renderProjectModal(project); }
      if (action.type === 'invoice_project') { closeModal(); if (typeof invoiceChoiceModal === 'function') invoiceChoiceModal(project); else toast('Open Invoices to prepare a draft invoice.'); }
    }
  });
  document.addEventListener('click', event => {
    if (!event.target.closest('[data-action="use-copilot-quote-proposal"]')) return;
    const proposal = pendingCopilotQuoteProposal;
    if (!proposal) { toast('This proposal is no longer available. Ask Sunwise to prepare it again.', true); return; }
    editQuoteModal(proposal.projectId, proposal.items, proposal.baseRevision, proposal.draftId || '');
  });
  document.addEventListener('click', async event => {
    if (!event.target.closest('[data-action="use-copilot-profile-proposal"]')) return;
    const proposal = pendingCopilotProfileProposal;
    pendingCopilotProfileProposal = null;
    if (!proposal) { toast('This profile suggestion is no longer available. Ask Sunwise to prepare it again.', true); return; }
    closeModal();
    try { await window.openAccountSettings({ field: proposal.field, value: proposal.value }); }
    catch (error) { toast(error.message || 'Could not open account settings.', true); }
  });
  document.addEventListener('click', event => {
    if (!event.target.closest('[data-action="use-copilot-inventory-proposal"]')) return;
    const proposal = pendingCopilotInventoryProposal;
    pendingCopilotInventoryProposal = null;
    if (!proposal) { toast('This inventory suggestion is no longer available. Ask Sunwise to prepare it again.', true); return; }
    closeModal();
    if (typeof window.openWhatsAppInventoryProposal !== 'function') { toast('The inventory review form is unavailable. Open Inventory and add the item manually.', true); return; }
    window.openWhatsAppInventoryProposal(proposal);
  });
  document.addEventListener('click', event => {
    if (!event.target.closest('[data-action="use-copilot-inventory-change-proposal"]')) return;
    const proposal = pendingCopilotInventoryChangeProposal;
    pendingCopilotInventoryChangeProposal = null;
    if (!proposal) { toast('This inventory change is no longer available. Ask Sunwise to prepare it again.', true); return; }
    closeModal();
    if (typeof window.openWhatsAppInventoryChangeProposal !== 'function') { toast('The inventory review form is unavailable. Open Inventory and edit the item manually.', true); return; }
    window.openWhatsAppInventoryChangeProposal(proposal);
  });
  document.addEventListener('click', event => {
    if (!event.target.closest('[data-action="use-copilot-inventory-delete-proposal"]')) return;
    const proposal = pendingCopilotInventoryDeleteProposal;
    pendingCopilotInventoryDeleteProposal = null;
    if (!proposal) { toast('This inventory removal request is no longer available. Ask Sunwise to prepare it again.', true); return; }
    const item = (Array.isArray(db.catalog) ? db.catalog : []).find(entry => entry.id === proposal.catalogId);
    if (!item || typeof deleteEquipmentModal !== 'function') { toast('That inventory item is no longer available. Refresh Inventory and prepare the removal again.', true); return; }
    closeModal();
    setView('catalog');
    deleteEquipmentModal(item.id);
  });
  document.addEventListener('keydown', event => {
    if (event.key === 'Escape' && el('#sunwise-copilot-overlay')) { event.preventDefault(); closeCopilotPanel(); }
  });
  document.addEventListener('submit', async event => {
    if (event.target.id === 'copilot-survey-form') {
      event.preventDefault();
      if (!copilotConsentAccepted) { toast('Accept the AI data agreement before preparing survey drafts.', true); return; }
      const form = event.target, input = form.elements.notes, notes = String(input.value || '').trim();
      if (!notes) return;
      const button = form.querySelector('button[type="submit"]');
      input.disabled = true; button.disabled = true;
      const finish = SunwiseFeedback.beginButton(button, 'Preparing draft…');
      try {
        const response = await fetch('/api/copilot/survey-drafts', {
          method: 'POST', credentials: 'same-origin', headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ notes })
        });
        const result = await response.json().catch(() => ({}));
        if (!response.ok) throw new Error(result.error || 'Could not prepare a survey draft.');
        copilotSurveyDrafts = [...copilotSurveyDrafts.filter(item => item.id !== result.id), {
          id: result.id, projectName: result.draft?.projectName || '', createdAt: result.createdAt, missing: result.missing || []
        }].slice(-20);
        form.reset();
        form.hidden = true;
        el('#copilot-chat-form').hidden = !copilotConfigured || !copilotConsentAccepted;
        renderCopilotSurveyDrafts();
        toast('Survey draft saved for your review. No project or quotation was created.');
      } catch (error) { toast(error.message || 'Could not prepare a survey draft.', true); }
      finally { finish(); if (input.isConnected) { input.disabled = false; button.disabled = false; } }
      return;
    }
    if (event.target.id !== 'copilot-chat-form') return;
    event.preventDefault(); const form = event.target;
    if (!copilotConsentAccepted) { toast('Accept the AI data agreement before chatting.', true); return; }
    const prompt = String(form.elements.prompt.value || '').trim(); if (!prompt) return;
    copilotMessages.push({ role: 'user', content: prompt, createdAt: new Date().toISOString() }); renderCopilotThread();
    const input = form.elements.prompt, button = form.querySelector('button[type="submit"]'); input.value = ''; input.disabled = true; button.disabled = true;
    const finish = SunwiseFeedback.beginButton(button, 'Working…');
    try {
      const response = await fetch('/api/copilot', { method: 'POST', credentials: 'same-origin', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ prompt, projectId: copilotProjectId || null, currentView }) });
      const result = await response.json(); if (!response.ok) throw new Error(result.error || 'The copilot could not answer.');
      copilotMessages = Array.isArray(result.messages) ? result.messages : [...copilotMessages, { role: 'assistant', content: result.answer, actions: result.actions || [] }]; renderCopilotThread();
    } catch (error) { copilotMessages.push({ role: 'assistant', content: error.message || 'The copilot could not answer. Please try again.' }); renderCopilotThread(); }
    finally { finish(); if (input.isConnected) { input.disabled = false; button.disabled = false; input.focus(); } }
  });

  async function kycReviewerStatus() {
    const response = await fetch('/api/account/kyc', { credentials: 'same-origin', cache: 'no-store' });
    if (!response.ok) throw new Error('Could not check identity review access.');
    return response.json();
  }
  document.addEventListener('click', async event => {
    if (!event.target.closest('[data-action="account-settings"]')) return;
    try {
      const status = await kycReviewerStatus();
      for (let attempt = 0; attempt < 30 && !el('.account-kyc'); attempt++) await new Promise(resolve => setTimeout(resolve, 100));
      const panel = el('.account-kyc');
      if (!panel) return;
      const privacyNote = panel.querySelector('.kyc-privacy-note');
      if (privacyNote) privacyNote.textContent = `Government IDs are encrypted and visible only to the designated platform reviewer. Files are removed from active app data after ${status.retentionDays || 730} days; encrypted backups may keep copies until their own expiry. Every submission is reviewed by a person and is never approved automatically.`;
      const form = panel.querySelector('#kyc-form');
      if (form && !status.submissionEnabled) {
        form.hidden = true;
        const notice = document.createElement('p'); notice.className = 'notice kyc-disabled-notice';
        notice.textContent = status.reviewer ? 'This account is designated to review other installers and cannot submit its own identity documents.' : `Identity submissions are paused until the platform reviewer is configured. To designate this account, set KYC_REVIEWER_INSTALLER_ID in Render to: ${status.installerId}`;
        form.before(notice);
      }
      if (!status.reviewer) return;
      if (panel && !el('[data-action="open-kyc-review"]')) panel.insertAdjacentHTML('beforeend', '<button type="button" class="button-secondary kyc-review-open" data-action="open-kyc-review">Review installer identity submissions</button>');
    } catch {}
  });

  async function openKycReviewQueue() {
    showModal('Installer identity review', 'Check the installer’s identity yourself before you record a decision.', '<div id="kyc-review-queue" class="kyc-review-queue"><p class="muted" data-feedback="progress" role="status">Loading submissions…</p></div>', '<button class="button-quiet" data-action="close-modal">Close</button>', true);
    const root = el('#kyc-review-queue');
    try {
      const response = await fetch('/api/admin/kyc', { credentials: 'same-origin', cache: 'no-store' }), result = await response.json();
      if (!response.ok) throw new Error(result.error || 'Could not load submissions.');
      if (!result.submissions.length) { root.innerHTML = '<p class="kyc-empty">No installer identity submissions to review.</p>'; return; }
      const inPerson = result.mode === 'in-person';
      root.innerHTML = result.submissions.map(item => {
        const contacts = item.contacts || {};
        const canVerify = !!contacts.canSubmitKyc;
        const readinessText = canVerify
          ? inPerson
            ? 'Check the original ID in person. Keep all ID details and copies out of the workspace.'
            : 'Contact and business profile checks are complete. You can review the identity document.'
          : `Installer action required before approval: email ${contacts.emailVerified ? 'verified' : 'not verified'}, phone ${contacts.phoneVerified ? 'verified' : 'not verified'}, business profile ${contacts.profileComplete ? 'complete' : 'incomplete'}.`;
        return `<article class="kyc-review-card">
          <header class="kyc-review-person"><div><strong>${esc(item.installerName)}</strong><small>${esc(item.installerEmail)} · ${inPerson ? 'In-person check requested' : `${esc(item.documentType)} · Submitted`} ${new Date(item.submittedAt).toLocaleDateString()}</small></div><span class="kyc-review-state">${esc(item.status)}</span></header>
          <div class="kyc-review-prerequisites ${canVerify ? 'ready' : ''}"><strong>${canVerify ? 'Ready for identity review' : 'Installer details still need verification'}</strong>${readinessText}</div>
          ${inPerson ? '' : `<div class="kyc-review-documents">${item.documents.map(doc => `<a class="button-quiet" href="/api/admin/kyc/document?installerId=${encodeURIComponent(item.installerId)}&slot=${encodeURIComponent(doc.slot)}" target="_blank" rel="noopener noreferrer">Download ${esc(doc.slot)} ID</a>`).join('')}</div>`}
          ${item.reviewNote ? `<p class="kyc-review-previous-note"><strong>Previous note</strong><br>${esc(item.reviewNote)}</p>` : ''}
          <form class="kyc-review-form" data-kyc-review="${esc(item.installerId)}"${inPerson ? ` data-requested-at="${esc(item.submittedAt)}"` : ''}>
            <label><span>Review decision</span><select name="decision" required><option value="">Choose a decision</option><option value="Verified"${canVerify ? '' : ' disabled'}>Verified by human review</option><option value="Needs changes">Needs changes</option></select></label>
            ${inPerson ? '' : `<label><span>Note for installer <small>(required when requesting changes)</small></span><textarea name="reviewNote" maxlength="500" placeholder="Explain what the installer needs to correct">${esc(item.reviewNote)}</textarea></label>`}
            <button class="button-primary" type="submit">Save review decision</button>
          </form>
        </article>`;
      }).join('');
    } catch (error) { root.innerHTML = `<p class="notice" data-feedback="failure" role="alert">${esc(error.message || 'Could not load submissions.')}</p>`; }
  }
  document.addEventListener('click', event => {
    if (event.target.closest('[data-action="open-kyc-review"]')) openKycReviewQueue();
  });
  document.addEventListener('submit', async event => {
    const form = event.target.closest('form[data-kyc-review]');
    if (!form) return;
    event.preventDefault();
    const values = new FormData(form);
    const decision = String(values.get('decision') || '');
    const payload = { installerId: form.dataset.kycReview, decision };
    if (form.dataset.requestedAt) payload.submittedAt = form.dataset.requestedAt;
    else payload.reviewNote = String(values.get('reviewNote') || '').trim();
    const confirmation = payload.submittedAt
      ? 'Confirm that you checked the original ID in person and verified the installer?'
      : 'Confirm that you personally checked the identity document and verified the installer?';
    if (decision === 'Verified' && !confirm(confirmation)) return;
    const button = form.querySelector('button[type="submit"]'); if (button) button.disabled = true;
    const finish = SunwiseFeedback.beginButton(button, 'Saving decision…');
    try {
      const response = await fetch('/api/admin/kyc/review', { method: 'POST', credentials: 'same-origin', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(payload) });
      const result = await response.json(); if (!response.ok) throw new Error(result.error || 'Could not save review.');
      toast(`Identity review saved: ${result.status}.`); openKycReviewQueue();
    } catch (error) { toast(error.message || 'Could not save review.', true); }
    finally { finish(); if (button?.isConnected) button.disabled = false; }
  });
  document.addEventListener('change', event => {
    if (event.target.matches('.kyc-review-form select[name="decision"]')) {
      const note = event.target.form?.elements.reviewNote;
      if (note) note.required = event.target.value === 'Needs changes';
    }
  });
})();
