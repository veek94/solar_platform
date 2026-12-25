(function () {
  'use strict';

  const core = window.SunwiseSurveyOutboxCore;
  if (!core) return;
  let active = false;
  let flushing = false;
  let retryCount = 0;
  let retryTimer = 0;
  let modalInstalled = false;

  function status(text, kind = '') {
    const node = document.querySelector('.sync-status');
    if (!node) return;
    const state = kind === 'is-error' ? 'failure' : kind === 'syncing' ? 'progress' : kind ? 'info' : 'success';
    SunwiseFeedback.setStatus(node, text, state);
  }

  function renderQueueBanner(commands, blocked = false) {
    const root = document.getElementById('app-content');
    if (!root) return;
    let banner = document.getElementById('offline-survey-notice');
    if (!commands.length) {
      banner?.remove();
      return;
    }
    const projectCount = new Set(commands.map(command => command.type === 'survey.create' ? command.payload?.project?.id : command.payload?.projectId).filter(Boolean)).size;
    const message = blocked
      ? `${projectCount} offline survey${projectCount === 1 ? '' : 's'} need review before syncing.`
      : `${projectCount} offline survey${projectCount === 1 ? '' : 's'} saved on this phone and waiting to sync.`;
    if (!banner) {
      banner = document.createElement('section');
      banner.id = 'offline-survey-notice';
      banner.className = 'offline-sync-banner';
      root.prepend(banner);
    }
    banner.innerHTML = `<div><strong>${blocked ? 'Sync needs your attention' : 'Offline surveys saved'}</strong><p>${esc(message)}</p></div><button type="button" class="button-secondary" data-offline-review>${blocked ? 'Review sync' : 'Sync now'}</button>`;
    banner.classList.toggle('is-error', blocked);
  }

  function uuid() {
    return crypto.randomUUID();
  }

  function compressImage(file) {
    return new Promise((resolve, reject) => {
      if (typeof createImageBitmap !== 'function') {
        reject(new Error('This browser cannot prepare survey photos for offline sync.'));
        return;
      }
      createImageBitmap(file).then(bitmap => {
        const scale = Math.min(1, 1600 / Math.max(bitmap.width, bitmap.height));
        const canvas = document.createElement('canvas');
        canvas.width = Math.max(1, Math.round(bitmap.width * scale));
        canvas.height = Math.max(1, Math.round(bitmap.height * scale));
        const context = canvas.getContext('2d', { alpha: false });
        if (!context) {
          bitmap.close?.();
          reject(new Error('This photo could not be prepared. Try another image.'));
          return;
        }
        context.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
        bitmap.close?.();
        canvas.toBlob(blob => {
          if (!blob) return reject(new Error('This photo could not be compressed. Try another image.'));
          if (blob.size > 2 * 1024 * 1024) return reject(new Error('A compressed survey photo is still over 2 MB. Choose a smaller image.'));
          resolve(blob);
        }, 'image/jpeg', 0.7);
      }).catch(() => reject(new Error('This photo could not be read. Choose a JPG, PNG, or WebP image.')));
    });
  }

  async function requestBackgroundSync() {
    try {
      const registration = await navigator.serviceWorker?.ready;
      if (registration && 'sync' in registration) await registration.sync.register('sunwise-survey-outbox');
    } catch { /* Foreground online and visibility events remain the fallback. */ }
  }

  function projectCommand(project, accountId, photos) {
    const createdAt = new Date().toISOString();
    const journalEntryId = photos.length ? uuid() : null;
    const command = {
      clientId: uuid(), accountId, type: 'survey.create',
      payload: { project: structuredClone(project), photoCount: photos.length, ...(journalEntryId ? { journalEntryId } : {}) },
      baseVersion: apiVersion, createdAt, state: 'pending'
    };
    const photoRecords = [];
    const photoCommands = photos.map(({ blob, name }, index) => {
      const photoId = uuid();
      photoRecords.push({ photoId, accountId, name, blob, createdAt });
      return {
        clientId: uuid(), accountId, type: 'survey.photo',
        payload: { projectId: project.id, photoId, journalEntryId, name, contentType: 'image/jpeg', blobId: photoId },
        photoId, baseVersion: apiVersion + index + 1, createdAt: new Date(Date.now() + index + 1).toISOString(), state: 'pending'
      };
    });
    return { commands: [command, ...photoCommands], photos: photoRecords };
  }

  async function submitSurvey(button) {
    const form = document.getElementById('new-project-form');
    if (!form || button.disabled || form.dataset.offlineSubmitting === 'true' || !form.reportValidity()) return;
    form.dataset.offlineSubmitting = 'true';
    button.disabled = true;
    const finish = SunwiseFeedback.beginButton(button, 'Saving survey…');
    try {
      const fileInput = form.querySelector('[data-offline-survey-photos]');
      const files = [...(fileInput?.files || [])];
      if (files.length > 3) throw new Error('Attach up to three survey photos.');
      if (files.some(file => file.size > 20 * 1024 * 1024)) throw new Error('Each original photo must be 20 MB or smaller.');
      const photos = await Promise.all(files.map(async file => ({ blob: await compressImage(file), name: file.name.replace(/[\r\n\u0000-\u001f]/g, '').slice(0, 120) || 'Survey photo.jpg' })));

      const before = new Set(db.projects.map(project => project.id));
      const originalSaveState = window.saveState;
      window.saveState = () => {
        try { localStorage.setItem('sunwise-platform-v1', JSON.stringify(db)); } catch { /* IndexedDB is the durable outbox. */ }
        return Promise.resolve(true);
      };
      try { createProject(form); }
      finally { window.saveState = originalSaveState; }
      const project = db.projects.find(entry => !before.has(entry.id));
      if (!project) return;
      const accountId = activeInstaller?.id;
      if (!accountId) throw new Error('Sign in again before saving an offline survey.');

      const batch = projectCommand(project, accountId, photos);
      project.offlineSync = { status: 'saved-on-phone', uploadedPhotos: 0, totalPhotos: photos.length, updatedAt: new Date().toISOString() };
      await core.enqueueBatch(batch.commands, batch.photos);
      try { localStorage.setItem('sunwise-platform-v1', JSON.stringify(db)); } catch { /* IndexedDB remains the source of queued drafts. */ }
      render();
      renderQueueBanner(await core.listCommands(accountId));
      status('Saved on phone · waiting to sync', 'is-offline');
      await requestBackgroundSync();
      if (navigator.onLine) {
        await flushQueue();
        const saved = findProject(project.id);
        if (saved && (!saved.offlineSync || saved.offlineSync.status === 'synced') &&
            activeInstaller?.id === accountId && currentView === 'projects' && !document.querySelector('#modal-root .modal')) {
          openProject(saved.id);
        }
      } else toast('Survey saved on this phone. It will sync when your connection returns.', false, 'info');
    } catch (error) {
      toast(error.message || 'The survey could not be saved for offline sync.', true);
      status('Offline survey not saved', 'is-error');
    } finally {
      finish();
      delete form.dataset.offlineSubmitting;
      button.disabled = false;
    }
  }

  function replaceServerProjects(results) {
    for (const result of results || []) {
      const project = result?.project;
      if (!project?.id) continue;
      const index = db.projects.findIndex(entry => entry.id === project.id);
      if (index >= 0) db.projects[index] = project;
      else db.projects.unshift(project);
    }
  }

  async function flushQueue() {
    if (!apiMode || !activeInstaller?.id || flushing || !navigator.onLine) return;
    flushing = true;
    try {
      const queued = await core.listCommands(activeInstaller.id);
      if (!queued.length) {
        retryCount = 0;
        renderQueueBanner([]);
        return;
      }
      status('Syncing offline surveys…', 'syncing');
      const result = await core.flush(activeInstaller.id);
      if (Number.isSafeInteger(result.version)) apiVersion = result.version;
      replaceServerProjects(result.results);
      if (result.blocked) {
        const command = result.commands.find(item => item.state === 'conflict' || item.state === 'rejected') || queued[0];
        const project = command.type === 'survey.create' ? command.payload.project : db.projects.find(item => item.id === command.payload?.projectId);
        if (project) {
          const local = db.projects.find(item => item.id === project.id);
          if (local) local.offlineSync = { ...(local.offlineSync || {}), status: command.state, updatedAt: new Date().toISOString(), conflict: command.result || null };
        }
        status('Offline survey needs review', 'is-error');
        renderQueueBanner(await core.listCommands(activeInstaller.id), true);
        toast(result.result?.error || (command.state === 'conflict' ? 'This survey conflicts with a newer workspace version. Review the offline queue before continuing.' : 'The server rejected an offline survey. Review the survey before retrying.'), true);
        render();
        await requestBackgroundSync();
        return;
      }
      const remaining = await core.listCommands(activeInstaller.id);
      if (!remaining.length) {
        retryCount = 0;
        status('All changes saved');
        renderQueueBanner([]);
        if (result.completed?.length) {
          render();
          toast('Offline survey synced to your workspace.');
        }
        return;
      }
      status('Saved on phone · syncing remaining surveys', 'is-offline');
      renderQueueBanner(remaining);
      await requestBackgroundSync();
      setTimeout(flushQueue, 50);
    } catch (error) {
      status('Saved on phone · sync will retry', 'is-offline');
      renderQueueBanner(await core.listCommands(activeInstaller.id).catch(() => []));
      retryCount = Math.min(retryCount + 1, 8);
      const delay = Math.min(300000, 2000 * (2 ** (retryCount - 1)));
      clearTimeout(retryTimer);
      retryTimer = setTimeout(flushQueue, delay);
      await requestBackgroundSync();
      console.warn('Offline survey sync deferred:', error.message);
    } finally { flushing = false; }
  }

  async function restoreQueuedSurveys() {
    if (!apiMode || !activeInstaller?.id) return;
    active = true;
    try {
      const queued = await core.listCommands(activeInstaller.id);
      for (const command of queued) {
        if (command.type !== 'survey.create') continue;
        const project = structuredClone(command.payload.project);
        project.offlineSync = {
          status: command.state === 'pending' ? 'saved-on-phone' : command.state,
          uploadedPhotos: 0,
          totalPhotos: command.payload.photoCount || 0,
          updatedAt: command.createdAt,
          conflict: command.result || null
        };
        if (!db.projects.some(entry => entry.id === project.id)) db.projects.unshift(project);
      }
      if (queued.length) {
        render();
        const blocked = queued.some(command => command.state === 'conflict' || command.state === 'rejected');
        renderQueueBanner(queued, blocked);
        status(blocked ? 'Offline survey needs review' : 'Saved on phone · syncing', blocked ? 'is-error' : 'is-offline');
        if (!blocked) await flushQueue();
      }
      await requestBackgroundSync();
    } catch (error) {
      console.warn('Offline survey queue could not be restored:', error.message);
    }
  }

  function installSurveyPhotoInput() {
    registerAppHandlerExtension('newProjectModal', next => function (...args) {
      const result = next(...args);
      const form = document.getElementById('new-project-form');
      if (!apiMode || !form || form.querySelector('[data-offline-survey-photos]')) return result;
      const review = form.querySelector('[data-survey-panel="review"]') || form;
      review.insertAdjacentHTML('beforeend', '<details class="offline-survey-photos"><summary>Survey photos <small>Optional · up to 3 images</small></summary><label class="form-field"><span>Attach site photos</span><input type="file" accept="image/*" multiple data-offline-survey-photos></label><p class="auth-hint">Photos are resized before they are saved on this device.</p></details>');
      return result;
    });
  }

  function installSubmitHandlers() {
    const intercept = event => {
      const form = event.target.closest?.('#new-project-form') || (event.target.matches?.('#modal-root button[form="new-project-form"]') ? document.getElementById('new-project-form') : null);
      if (!form || !apiMode || !activeInstaller?.id) return;
      event.preventDefault();
      event.stopImmediatePropagation();
      const button = document.querySelector('#modal-root button[form="new-project-form"]');
      if (button && !button.disabled) prepareSurveyQuote(form,()=>void submitSurvey(button));
    };
    document.addEventListener('submit', intercept, true);
    document.addEventListener('click', event => {
      if (!event.target.closest?.('#modal-root button[form="new-project-form"]')) return;
      intercept(event);
    }, true);
  }

  function installConflictReview() {
    if (modalInstalled) return;
    modalInstalled = true;
    const open = async () => {
      const commands = await core.listCommands(activeInstaller?.id);
      const blocked = commands.filter(item => item.state === 'conflict' || item.state === 'rejected');
      if (!blocked.length) return;
      const rows = blocked.map(command => {
        const local = command.type === 'survey.create' ? command.payload.project : null;
        const server = command.result?.serverCopy;
        const serverSummary = server ? `<p><strong>Current server copy:</strong> ${esc(server.name)} · ${esc(server.customer)} · ${esc(server.status)}</p>` : '<p>The server has no project with this ID.</p>';
        const actions = command.state === 'conflict' && command.type === 'survey.create'
          ? `<button class="button-secondary" type="button" data-offline-fork="${esc(command.clientId)}">Keep my survey as a new project</button>${server ? `<button class="button-quiet" type="button" data-offline-discard="${esc(command.clientId)}">Use the server version</button>` : ''}`
          : command.state === 'conflict' && command.type === 'survey.photo'
            ? `<button class="button-secondary" type="button" data-offline-rebase-photos="${esc(command.clientId)}">Retry photos against the current project</button>`
            : `<button class="button-quiet" type="button" data-offline-discard="${esc(command.clientId)}">Discard this rejected draft</button>`;
        return `<article class="offline-conflict-card"><h3>${esc(local?.name || command.payload?.projectId || 'Offline survey')}</h3><p>${esc(command.result?.error || 'The server copy has changed.')}</p>${serverSummary}<div class="inline-actions">${actions}</div></article>`;
      }).join('');
      showModal('Offline survey review', 'Review the saved and current versions, then choose how to proceed.', `<div class="offline-conflict-list">${rows}<p class="notice">The app does not merge conflicting surveys silently. Keeping a draft creates a separate project; retrying photos explicitly attaches them to the current server project.</p></div>`, '<button class="button-quiet" data-action="close-modal">Close</button>', true);
    };
    document.addEventListener('click', async event => {
      if (event.target.closest?.('[data-offline-review]')) {
        const commands = await core.listCommands(activeInstaller?.id).catch(() => []);
        if (commands.some(item => item.state === 'conflict' || item.state === 'rejected')) void open();
        else void flushQueue();
      }
      const discard = event.target.closest?.('[data-offline-discard]');
      const fork = event.target.closest?.('[data-offline-fork]');
      const rebase = event.target.closest?.('[data-offline-rebase-photos]');
      if (fork || rebase) {
        const action = fork || rebase;
        const all = await core.listCommands(activeInstaller?.id);
        const selected = all.find(item => item.clientId === action.dataset[fork ? 'offlineFork' : 'offlineRebasePhotos']);
        const projectId = selected?.type === 'survey.create' ? selected.payload?.project?.id : selected?.payload?.projectId;
        const group = all.filter(item => item.type === 'survey.create' ? item.payload?.project?.id === projectId : item.payload?.projectId === projectId);
        try {
          const latestResponse = await fetch('/api/workspace', { credentials: 'same-origin', cache: 'no-store' });
          const latest = await latestResponse.json().catch(() => ({}));
          if (!latestResponse.ok) throw new Error(latest.error || 'Could not load the latest workspace for conflict review.');
          apiVersion = latest.version;
          activeInstaller = { ...activeInstaller, plan: latest.plan || activeInstaller.plan, projectQuota: latest.projectQuota || activeInstaller.projectQuota };
          const photoCommands = group.filter(item => item.type === 'survey.photo');
          let replacements;
          let localCopy = null;
          if (fork) {
            const original = group.find(item => item.type === 'survey.create');
            if (!original) throw new Error('The saved survey draft is no longer available.');
            localCopy = structuredClone(original.payload.project);
            localCopy.id = `prj-offline-${uuid()}`;
            delete localCopy.offlineSync;
            const createdAt = new Date().toISOString();
            replacements = [{
              ...original, clientId: uuid(), baseVersion: latest.version, createdAt, state: 'pending',
              payload: { ...original.payload, project: localCopy, photoCount: photoCommands.length }
            }, ...photoCommands.map((item, index) => ({
              ...item, clientId: uuid(), baseVersion: latest.version + index + 1,
              createdAt: new Date(Date.now() + index + 1).toISOString(), state: 'pending',
              payload: { ...item.payload, projectId: localCopy.id }
            }))];
          } else {
            const serverProject = latest.workspace?.projects?.find(item => item.id === projectId);
            if (!serverProject) throw new Error('The project no longer exists on the server. Keep the queue for review or discard the pending photos.');
            if (serverProject.offlineSync?.status !== 'syncing') throw new Error('The server project is no longer waiting for these photos. Review its current journal before retrying.');
            replacements = photoCommands.map((item, index) => ({
              ...item, clientId: uuid(), baseVersion: latest.version + index,
              createdAt: new Date(Date.now() + index).toISOString(), state: 'pending'
            }));
          }
          await core.replaceCommands(group, replacements);
          if (localCopy) {
            const serverCopy = selected.result?.serverCopy;
            if (!serverCopy) db.projects = db.projects.filter(project => project.id !== projectId);
            if (serverCopy && !db.projects.some(project => project.id === serverCopy.id)) db.projects.unshift(serverCopy);
            localCopy.offlineSync = { status: 'saved-on-phone', uploadedPhotos: 0, totalPhotos: photoCommands.length, updatedAt: new Date().toISOString() };
            db.projects.unshift(localCopy);
          }
          render();
          closeModal();
          renderQueueBanner(await core.listCommands(activeInstaller.id));
          status('Saved on phone · syncing', 'is-offline');
          await flushQueue();
        } catch (error) { toast(error.message || 'The offline survey could not be requeued.', true); }
        return;
      }
      if (!discard) return;
      const commands = await core.listCommands(activeInstaller?.id);
      const selectedCommand = commands.find(item => item.clientId === discard.dataset.offlineDiscard);
      const projectId = selectedCommand?.type === 'survey.create' ? selectedCommand.payload?.project?.id : selectedCommand?.payload?.projectId;
      const selected = commands.filter(item => item.type === 'survey.create' ? item.payload?.project?.id === projectId : item.payload?.projectId === projectId);
      await core.removeCommands(selected);
      const serverCopy = selectedCommand?.result?.serverCopy;
      if (serverCopy) {
        const index = db.projects.findIndex(project => project.id === serverCopy.id);
        if (index >= 0) db.projects[index] = serverCopy;
        else db.projects.unshift(serverCopy);
      } else if (selectedCommand?.type === 'survey.create') {
        db.projects = db.projects.filter(project => project.id !== projectId);
      }
      closeModal();
      render();
      const remaining = await core.listCommands(activeInstaller?.id);
      status(remaining.length ? 'Other offline surveys need review' : 'All changes saved', remaining.length ? 'is-error' : '');
      if (!remaining.length) await flushQueue();
      else renderQueueBanner(remaining, remaining.some(item => item.state === 'conflict' || item.state === 'rejected'));
      toast('The unsynced local survey was discarded. The server version remains unchanged.');
    });
  }

  installSurveyPhotoInput();
  installSubmitHandlers();
  installConflictReview();
  window.addEventListener('sunwise:workspace-ready', restoreQueuedSurveys);
  window.addEventListener('online', flushQueue);
  window.addEventListener('focus', flushQueue);
  document.addEventListener('visibilitychange', () => { if (!document.hidden) void flushQueue(); });
  if (apiMode && activeInstaller?.id) void restoreQueuedSurveys();
})();
