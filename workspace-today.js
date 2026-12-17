(() => {
  'use strict';
  let whatsappInboxCount = 0;
  let whatsappInboxMessageOrder = [];
  const selectedWhatsAppMessageIds = new Set();
  const dateLabel = value => {
    const date = new Date(`${value}T00:00:00.000Z`);
    return Number.isFinite(date.getTime()) ? new Intl.DateTimeFormat('en-NG', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'Africa/Lagos' }).format(date) : value;
  };
  function todayView() {
    const today = window.SunwiseTodayQueue.lagosDate();
    const tasks = window.SunwiseTodayQueue.buildTodayQueue({ projects: db.projects, invoices: activeInvoices(), today });
    const urgentCount = tasks.filter(task => task.priority <= 1).length;
    const actions = tasks.map(task => {
      const projectButton = task.projectId ? `<button type="button" class="button-quiet" data-action="open-project" data-id="${esc(task.projectId)}">Open project</button>` : '';
      const taskButton = task.kind === 'invoice-create'
        ? `<button type="button" class="button-primary" data-action="create-invoice-from-accepted" data-id="${esc(task.projectId)}">Create invoice</button>`
        : task.kind === 'payment-notice'
          ? `<button type="button" class="button-primary" data-action="review-payment-notice" data-id="${esc(task.invoiceId)}" data-amount="${esc(task.amount)}" data-reference="${esc(task.reference)}">Review transfer</button>`
          : '';
      let messageButton = '';
      if (task.kind.startsWith('invoice-') && task.phone && window.SunwiseEngineeringUtils?.normalizeNgPhone(task.phone)) {
        const text = `Hello ${task.customer}, this is a reminder about invoice ${task.invoiceId}. The outstanding balance is ${money(task.balance)}${task.dueDate ? `, due ${dateLabel(task.dueDate)}` : ''}. Please let me know if you have already made the payment. Thank you.`;
        const link = window.SunwiseEngineeringUtils.whatsappLink(task.phone, text);
        messageButton = `<a class="button-secondary" href="${esc(link)}" target="_blank" rel="noopener noreferrer">Draft WhatsApp reminder</a>`;
      }
      const meta = task.dueDate ? `<small>Due ${esc(dateLabel(task.dueDate))}</small>` : '';
      const tag = task.priority === 0 ? 'Needs response' : task.priority === 1 ? (task.kind === 'invoice-overdue' ? 'Overdue' : 'Due today') : task.priority === 2 ? 'Due soon' : 'Follow up';
      return `<article class="today-task"><div class="today-task-priority priority-${task.priority}">${esc(tag)}</div><div class="today-task-copy"><h2>${esc(task.title)}</h2><p>${esc(task.detail)}</p>${meta}</div><div class="today-task-actions">${taskButton}${messageButton}${projectButton}</div></article>`;
    }).join('');
    return `${pageHead('WORKSPACE', 'Today', 'Customer follow-ups, invoices due, and the next project actions.', '<button class="button-primary" data-action="new-project">＋ New project</button>')}
      <section class="today-summary"><div><span>Open actions</span><strong>${tasks.length}</strong></div><div><span>Needs attention today</span><strong>${urgentCount}</strong></div><small>Generated ${esc(dateLabel(today))} · reminders open as drafts for you to review</small></section>
      <section class="panel today-whatsapp-panel"><div class="panel-head"><div><div class="panel-title">WhatsApp messages</div><div class="panel-subtitle">Messages from your verified business number appear here for review. They never create or edit a quote automatically.</div></div></div><div id="today-whatsapp-inbox" class="today-whatsapp-inbox"><div class="empty-state">Loading your WhatsApp inbox…</div></div></section>
      <section class="panel today-queue-panel"><div class="panel-head"><div><div class="panel-title">Your action list</div><div class="panel-subtitle">Priority is based on customer replies and invoice due dates.</div></div></div><div class="today-queue">${actions || '<div class="empty-state">You are all caught up. New customer replies, quote follow-ups, and invoices due within three days will appear here.</div>'}</div></section>`;
  }

  function renderWhatsAppInbox(data) {
    const slot = document.querySelector('#today-whatsapp-inbox');
    if (!slot) return;
    if (!data.receiveConfigured) {
      whatsappInboxCount = 0;
      slot.innerHTML = '<div class="empty-state">WhatsApp intake is not connected yet. Configure the Meta Cloud API webhook and verify the app before messages can arrive.</div>';
      return;
    }
    const consent = !!data.aiConsentAccepted;
    const consentMarkup = `<section class="today-wa-ai-consent" aria-label="WhatsApp AI survey consent"><div><strong>AI survey drafts</strong><p>Optional. When you ask Sunwise to prepare a draft, the WhatsApp message or messages you select—including any customer or site details—are sent to the configured AI provider. The draft is only a starting point: Sunwise will not create a project, quote, or invoice until you review and submit it. You can revoke consent here; revoking also removes saved AI drafts.</p>${data.aiConfigured ? '' : '<small>AI survey drafts are unavailable until an AI provider key is configured.</small>'}</div><button type="button" class="${consent ? 'button-quiet' : 'button-secondary'}" data-action="${consent ? 'revoke-whatsapp-ai' : 'enable-whatsapp-ai'}" ${!data.aiConfigured && !consent ? 'disabled title="Configure the AI provider first."' : ''}>${consent ? 'Revoke AI consent' : 'Enable AI survey drafts'}</button></section>`;
    const messages = Array.isArray(data.messages) ? data.messages : [];
    whatsappInboxMessageOrder = messages.map(item => item.id);
    const availableIds = new Set(whatsappInboxMessageOrder);
    for (const id of selectedWhatsAppMessageIds) if (!availableIds.has(id)) selectedWhatsAppMessageIds.delete(id);
    window.__sunwiseWhatsAppSurveyDrafts = Object.fromEntries(messages.filter(item => item.surveyDraft?.draft).map(item => [item.id, item.surveyDraft.draft]));
    whatsappInboxCount = messages.filter(item => item.status !== 'reviewed').length;
    if (!messages.length) {
      slot.innerHTML = `${consentMarkup}<div class="empty-state">No WhatsApp messages yet.${data.replyConfigured ? '' : ' Message replies also need the Cloud API access token configured.'}</div>`;
      return;
    }
    const selectedCount = selectedWhatsAppMessageIds.size;
    const batchToolbar = consent ? `<div class="today-wa-batch-toolbar"><div><strong>Build a survey from several messages</strong><small data-wa-selected-count>${selectedCount} selected · choose related messages from one survey</small></div><button type="button" class="button-secondary" data-action="prepare-whatsapp-batch" ${selectedCount ? '' : 'disabled'}>Prepare selected messages as one survey</button></div>` : '';
    slot.innerHTML = `${consentMarkup}${batchToolbar}${messages.map(item => {
      const stamp = Date.parse(item.receivedAt || '');
      const when = Number.isFinite(stamp) ? new Date(stamp).toLocaleString('en-NG', { dateStyle: 'medium', timeStyle: 'short', timeZone: 'Africa/Lagos' }) : 'Received';
      const survey = item.surveyDraft?.draft;
      const surveyMarkup = survey ? `<div class="today-wa-survey-draft"><strong>AI survey draft · review required</strong><p>${esc(survey.customerName || 'Customer name not stated')}${survey.city || survey.state ? ` · ${esc([survey.city, survey.state].filter(Boolean).join(', '))}` : ''}</p>${survey.appliances?.length ? `<ul>${survey.appliances.map(appliance => `<li>${appliance.qty == null ? 'Quantity not stated' : `× ${esc(appliance.qty)}`} ${esc(appliance.name)} · ${appliance.watts == null ? 'Wattage unknown' : `${esc(appliance.watts)} W`} · ${appliance.hoursPerDay == null ? 'Daily hours unknown' : `${esc(appliance.hoursPerDay)} h/day`} · ${appliance.backupHours == null ? 'Backup hours unknown' : `${esc(appliance.backupHours)} h backup`}</li>`).join('')}</ul>` : '<p>No appliance quantities were confidently identified. Add the survey details manually.</p>'}${item.surveyDraft.missing?.length ? `<small>Still needed: ${esc(item.surveyDraft.missing.join(', '))}.</small>` : '<small>Confirm every detail before creating a project.</small>'}<small>Prepared from ${Number(item.surveyDraft.sourceMessageCount) || 1} selected message${(Number(item.surveyDraft.sourceMessageCount) || 1) === 1 ? '' : 's'}.</small><div class="today-wa-draft-actions"><button type="button" class="button-secondary" data-action="use-whatsapp-survey-draft" data-id="${esc(item.id)}">Review in new survey</button></div></div>` : '';
      const selectMarkup = consent ? `<label class="today-wa-select"><input type="checkbox" data-wa-select-id="${esc(item.id)}" ${selectedWhatsAppMessageIds.has(item.id) ? 'checked' : ''}><span>Include in survey draft</span></label>` : '';
      const prepare = consent && !survey ? `<button type="button" class="button-secondary" data-action="prepare-whatsapp-survey" data-id="${esc(item.id)}">Prepare survey draft with AI</button>` : '';
      const markReviewed = item.status === 'reviewed' ? '' : `<button type="button" class="button-quiet" data-action="review-whatsapp-message" data-id="${esc(item.id)}">Mark reviewed</button>`;
      const acknowledgementLabels = {
        accepted: 'Sunwise reply accepted by WhatsApp', sent: 'Sunwise reply sent',
        delivered: 'Sunwise reply delivered', read: 'Sunwise reply read',
        failed: 'Sunwise reply could not be sent'
      };
      const acknowledgement = acknowledgementLabels[item.acknowledgementStatus];
      const acknowledgementMarkup = acknowledgement
        ? `<small class="today-wa-delivery-status delivery-${esc(item.acknowledgementStatus)}" role="status">${esc(acknowledgement)}</small>` : '';
      const retryAcknowledgement = item.canRetryAcknowledgement
        ? `<button type="button" class="button-secondary" data-action="retry-whatsapp-acknowledgement" data-id="${esc(item.id)}">Retry reply once</button>` : '';
      return `<article class="today-whatsapp-message"><div class="today-whatsapp-message-head"><strong>${item.status === 'reviewed' ? 'Reviewed' : 'Needs review'}</strong><small>${esc(when)}</small></div><p>${esc(item.message)}</p>${acknowledgementMarkup}${selectMarkup}<div class="today-wa-message-actions">${prepare}${retryAcknowledgement}${markReviewed}</div>${surveyMarkup}</article>`;
    }).join('')}`;
  }

  async function refreshWhatsAppInbox() {
    const slot = document.querySelector('#today-whatsapp-inbox');
    if (!slot || currentView !== 'today' || portalMode || !activeInstaller) return;
    if (!apiMode) return renderWhatsAppInbox({ receiveConfigured: false, messages: [] });
    try {
      const response = await fetch('/api/whatsapp/inbox', { credentials: 'same-origin', cache: 'no-store' });
      if (!response.ok) throw new Error('Inbox unavailable');
      renderWhatsAppInbox(await response.json());
      const count = window.SunwiseTodayQueue.buildTodayQueue({ projects: db.projects, invoices: activeInvoices() }).length + whatsappInboxCount;
      const badge = document.querySelector('#today-count');
      if (badge) badge.textContent = count ? String(count) : '';
    } catch {
      slot.innerHTML = '<div class="empty-state">WhatsApp messages could not be loaded. Reopen Today to try again.</div>';
    }
  }

  window.SunwiseAppHandlers.extend('render', next => function (...args) {
    const result = next(...args);
    if (currentView === 'today' && !portalMode && activeInstaller) {
      const root = document.querySelector('#app-content');
      if (root) root.innerHTML = todayView();
      const crumb = document.querySelector('#crumb-current');
      if (crumb) crumb.textContent = 'Today';
      refreshWhatsAppInbox();
    }
    const count = window.SunwiseTodayQueue.buildTodayQueue({ projects: db.projects, invoices: activeInvoices() }).length + whatsappInboxCount;
    const badge = document.querySelector('#today-count');
    if (badge) badge.textContent = count ? String(count) : '';
    return result;
  });

  document.addEventListener('click', async event => {
    const enable = event.target.closest('[data-action="enable-whatsapp-ai"]');
    const revoke = event.target.closest('[data-action="revoke-whatsapp-ai"]');
    const prepare = event.target.closest('[data-action="prepare-whatsapp-survey"]');
    const prepareBatch = event.target.closest('[data-action="prepare-whatsapp-batch"]');
    const useDraft = event.target.closest('[data-action="use-whatsapp-survey-draft"]');
    if (enable || revoke) {
      const button = enable || revoke;
      button.disabled = true;
      const finish = SunwiseFeedback.beginButton(button, 'Saving preference…');
      try {
        const response = await fetch('/api/whatsapp/ai-consent', {
          method: 'POST', credentials: 'same-origin', headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ accepted: !!enable })
        });
        const result = await response.json().catch(() => ({}));
        if (!response.ok) throw new Error(result.error || 'Could not update WhatsApp AI consent.');
        toast(enable ? 'WhatsApp AI survey draft consent enabled.' : 'WhatsApp AI consent revoked and saved drafts removed.');
        await refreshWhatsAppInbox();
      } catch (error) {
        toast(error.message || 'Could not update WhatsApp AI consent.', true);
      } finally { finish(); if (button.isConnected) button.disabled = false; }
      return;
    }
    if (prepare || prepareBatch) {
      const button = prepare || prepareBatch;
      const messageIds = prepareBatch ? whatsappInboxMessageOrder.filter(id => selectedWhatsAppMessageIds.has(id)) : [prepare.dataset.id];
      if (!messageIds.length) return toast('Select at least one WhatsApp message first.', true);
      button.disabled = true;
      const finish = SunwiseFeedback.beginButton(button, 'Preparing draft…');
      try {
        const response = await fetch(`/api/whatsapp/inbox/${encodeURIComponent(messageIds[0])}/prepare-survey`, {
          method: 'POST', credentials: 'same-origin', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(prepareBatch ? { messageIds } : {})
        });
        const result = await response.json().catch(() => ({}));
        if (!response.ok) throw new Error(result.error || 'Could not prepare a survey draft.');
        if (prepareBatch) selectedWhatsAppMessageIds.clear();
        toast('AI survey draft is ready for review.');
        await refreshWhatsAppInbox();
      } catch (error) {
        toast(error.message || 'Could not prepare a survey draft.', true);
      } finally {
        finish();
        if (button.isConnected) button.disabled = false;
      }
      return;
    }
    if (useDraft) {
      const draft = window.__sunwiseWhatsAppSurveyDrafts?.[useDraft.dataset.id];
      if (!draft) return toast('Survey draft is unavailable. Refresh Today and try again.', true);
      if (typeof newProjectModal !== 'function') return toast('The survey form could not be opened.', true);
      newProjectModal();
      requestAnimationFrame(() => {
        const form = document.querySelector('#new-project-form');
        if (!form) return toast('The survey form could not be opened.', true);
        const setValue = (name, value) => { if (value != null && form.elements[name]) form.elements[name].value = value; };
        setValue('customer', draft.customerName);
        setValue('phone', draft.customerPhone);
        setValue('name', draft.projectName || (draft.customerName ? `Survey for ${draft.customerName}` : ''));
        setValue('address', draft.address);
        setValue('city', draft.city);
        if (draft.state && form.elements.state) {
          const option = [...form.elements.state.options].find(entry => entry.value.toLowerCase() === draft.state.toLowerCase());
          if (option) form.elements.state.value = option.value;
        }
        const list = form.querySelector('.appliance-list');
        if (list && typeof applianceRow === 'function') {
          const rows = draft.appliances.map((item, index) => applianceRow({
            name: item.name, qty: item.qty ?? '', watts: item.watts ?? '', hours: item.hoursPerDay ?? '', backupHours: item.backupHours ?? ''
          }, index));
          list.innerHTML = rows.join('') || applianceRow({ name: '', qty: '', watts: '', hours: '', backupHours: '' }, 0);
        }
        form.dataset.whatsappDraft = 'true';
        const notice = document.createElement('div');
        notice.className = 'notice whatsapp-survey-review-notice';
        notice.innerHTML = '<strong>AI draft — verify before creating.</strong> Customer details and appliance names came from the WhatsApp message. Enter any missing quantities, nameplate watts, daily-use hours and backup hours. The AI has not sized the system or selected prices.';
        form.prepend(notice);
        const hasCompleteApplianceData = draft.appliances.length > 0 && draft.appliances.every(item => item.qty !== null && item.watts !== null && item.hoursPerDay !== null && item.backupHours !== null);
        if (hasCompleteApplianceData && typeof updateSizing === 'function') updateSizing();
        else {
          const preview = form.querySelector('#sizing-preview');
          if (preview) preview.innerHTML = '<div class="notice">Complete each appliance row before the system estimate can be calculated.</div>';
        }
      });
      return;
    }
    const button = event.target.closest('[data-action="review-whatsapp-message"]');
    if (!button) return;
    button.disabled = true;
    const finish = SunwiseFeedback.beginButton(button, 'Marking as reviewed…');
    try {
      const response = await fetch(`/api/whatsapp/inbox/${encodeURIComponent(button.dataset.id)}/review`, {
        method: 'POST', credentials: 'same-origin', headers: { 'Content-Type': 'application/json' }, body: '{}'
      });
      if (!response.ok) throw new Error('Could not update message status.');
      toast('WhatsApp message marked as reviewed.');
      await refreshWhatsAppInbox();
    } catch (error) {
      toast(error.message || 'Could not update message status.', true);
    } finally { finish(); if (button.isConnected) button.disabled = false; }
  });

  document.addEventListener('click', async event => {
    const button = event.target.closest('[data-action="retry-whatsapp-acknowledgement"]');
    if (!button) return;
    button.disabled = true;
    const finish = SunwiseFeedback.beginButton(button, 'Retrying reply…');
    try {
      const response = await fetch(`/api/whatsapp/inbox/${encodeURIComponent(button.dataset.id)}/retry-acknowledgement`, {
        method: 'POST', credentials: 'same-origin'
      });
      const result = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(result.error || 'Could not retry the WhatsApp reply.');
      toast('WhatsApp accepted the retry. Delivery status will update automatically.');
      await refreshWhatsAppInbox();
    } catch (error) {
      toast(error.message || 'Could not retry the WhatsApp reply.', true);
      await refreshWhatsAppInbox();
    } finally { finish(); if (button.isConnected) button.disabled = false; }
  });

  document.addEventListener('change', event => {
    const checkbox = event.target.closest('[data-wa-select-id]');
    if (!checkbox) return;
    const id = checkbox.dataset.waSelectId;
    if (checkbox.checked) selectedWhatsAppMessageIds.add(id);
    else selectedWhatsAppMessageIds.delete(id);
    const count = selectedWhatsAppMessageIds.size;
    const button = document.querySelector('[data-action="prepare-whatsapp-batch"]');
    const label = document.querySelector('[data-wa-selected-count]');
    if (button) button.disabled = count === 0;
    if (label) label.textContent = `${count} selected · choose related messages from one survey`;
  });

  window.SunwiseAppHandlers.extend('createProject', next => function (form, ...args) {
    if (form?.dataset.whatsappDraft === 'true') {
      const rows = [...form.querySelectorAll('.appliance-item')].filter(row => row.querySelector('[name="appliance-name"]')?.value.trim());
      const incomplete = !rows.length || rows.some(row => {
        const value = name => Number(row.querySelector(`[name="${name}"]`)?.value);
        return !Number.isInteger(value('appliance-qty')) || value('appliance-qty') < 1
          || !Number.isFinite(value('appliance-watts')) || value('appliance-watts') <= 0
          || !Number.isFinite(value('appliance-hours')) || value('appliance-hours') < 0 || value('appliance-hours') > 24
          || !Number.isFinite(value('appliance-backup')) || value('appliance-backup') < 0 || value('appliance-backup') > 24;
      });
      if (incomplete) {
        toast('Complete quantity, wattage, daily-use hours and backup hours for every WhatsApp appliance before creating this project.', true);
        return;
      }
    }
    return next(form, ...args);
  });

  setInterval(() => {
    if (document.visibilityState === 'visible') refreshWhatsAppInbox();
  }, 30_000);

  window.SunwiseAppHandlers.extend('renderProjectModal', next => function (project, ...args) {
    const result = next(project, ...args);
    const output = document.querySelector('.share-link-output');
    if (!project || detailTab !== 'overview' || currentShareProjectId !== project.id || !currentShareUrl || !output) return result;
    if (output.querySelector('.whatsapp-share-link')) return result;
    const phone = window.SunwiseEngineeringUtils?.normalizeNgPhone(project.phone);
    if (!phone) {
      output.insertAdjacentHTML('beforeend', '<small class="share-note">Add a valid customer phone number to prepare a WhatsApp message.</small>');
      return result;
    }
    const message = `Hello ${project.customer || 'there'}, please review your solar quotation for ${project.name || 'your project'}: ${currentShareUrl}`;
    const link = window.SunwiseEngineeringUtils.whatsappLink(phone, message);
    output.insertAdjacentHTML('beforeend', `<a class="button-secondary whatsapp-share-link" href="${esc(link)}" target="_blank" rel="noopener noreferrer">Share via WhatsApp</a><small class="share-note">WhatsApp opens a draft for you to review and send.</small>`);
    return result;
  });
})();
