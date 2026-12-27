(() => {
  'use strict';
  let whatsappInboxCount = 0;
  let leadOfferCount = 0;
  let leadRoutingUnavailable = false;
  let whatsappInboxMessageOrder = [];
  const selectedWhatsAppMessageIds = new Set();
  let inboxFilter = 'open';
  let lastInboxData = null;
  let linkedWhatsAppDraftId = '';
  let linkedWhatsAppDraftTimer = null;
  let linkedWhatsAppDraftAttempts = 0;
  function linkedMessageId(hash) {
    const encoded = /^#whatsapp-(?:draft|command)=(.{1,620})$/.exec(hash)?.[1];
    if (!encoded) return '';
    try {
      const id = decodeURIComponent(encoded);
      return /^wamid\.[A-Za-z0-9._~+/=-]{8,200}$/.test(id) ? id : '';
    } catch { return ''; }
  }
  function openWhatsAppSurvey(id) {
    const draftRecord = window.__sunwiseWhatsAppSurveyDrafts?.[id];
    if (draftRecord?.projectId) {
      if (db.projects.some(project => project.id === draftRecord.projectId)) return openProject(draftRecord.projectId);
      return toast('Refresh Projects to load the saved WhatsApp quotation.', true);
    }
    const draft = draftRecord?.draft;
    if (!draft) return toast('Survey draft is unavailable. Refresh Today and try again.', true);
    const wattageDefaults = Array.isArray(draftRecord.wattageDefaults) ? draftRecord.wattageDefaults : [];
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
      const backupWindow = draft.backupWindow;
      const hasBackupWindow = Number.isInteger(backupWindow?.start) && backupWindow.start >= 0 && backupWindow.start <= 23
        && Number.isInteger(backupWindow?.end) && backupWindow.end >= 0 && backupWindow.end <= 24;
      if (hasBackupWindow && form.elements.backupStart && form.elements.backupEnd) {
        form.elements.backupStart.value = String(backupWindow.start);
        form.elements.backupEnd.value = String(backupWindow.end);
        form.dataset.backupWindowCustomized = 'true';
      }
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
      const priorWattageText = wattageDefaults.length
        ? ` Historical wattage suggestions: ${wattageDefaults.map(item => `${esc(item.applianceName)}: ${esc(item.watts)} W from ${esc(item.sourceProjectName)}`).join('; ')}. Verify each value against this installation.`
        : '';
      notice.innerHTML = `<strong>AI draft — verify before creating.</strong> Customer details and appliance names came from the WhatsApp message. Enter any missing quantities, nameplate watts, daily-use hours and appliance backup hours.${priorWattageText} ${hasBackupWindow ? 'Confirm the extracted backup start and end times in the survey.' : 'No backup window was stated; set or confirm the start and end times before relying on the estimate.'} The AI has not sized the system or selected prices.`;
      form.prepend(notice);
      const hasCompleteApplianceData = draft.appliances.length > 0 && draft.appliances.every(item => item.qty !== null && item.watts !== null && item.hoursPerDay !== null && item.backupHours !== null);
      if (hasCompleteApplianceData && typeof updateSizing === 'function') updateSizing();
      else {
        const preview = form.querySelector('#sizing-preview');
        if (preview) preview.innerHTML = '<div class="notice">Complete each appliance row before the system estimate can be calculated.</div>';
      }
    });
  }
  function openLinkedWhatsAppDraft() {
    const id = linkedMessageId(location.hash);
    if (!id) { linkedWhatsAppDraftId = ''; linkedWhatsAppDraftAttempts = 0; return; }
    if (id !== linkedWhatsAppDraftId) { linkedWhatsAppDraftId = id; linkedWhatsAppDraftAttempts = 0; }
    if (!activeInstaller || portalMode) return;
    if (currentView !== 'today') { setView('today'); return; }
    const surveyLink = location.hash.startsWith('#whatsapp-draft=');
    if (!document.getElementById(`whatsapp-message-${id}`) && inboxFilter !== 'all' &&
        lastInboxData?.messages?.some(item => item.id === id)) {
      inboxFilter = 'all';
      renderWhatsAppInbox(lastInboxData, true);
    }
    const card = document.getElementById(`whatsapp-message-${id}`);
    for (let parent = card?.parentElement; parent; parent = parent.parentElement) {
      if (parent.tagName === 'DETAILS') parent.open = true;
    }
    if (surveyLink ? window.__sunwiseWhatsAppSurveyDrafts?.[id]?.draft : card) {
      clearTimeout(linkedWhatsAppDraftTimer);
      linkedWhatsAppDraftTimer = null;
      history.replaceState(history.state, '', location.pathname + location.search);
      linkedWhatsAppDraftId = '';
      linkedWhatsAppDraftAttempts = 0;
      if (surveyLink) return openWhatsAppSurvey(id);
      card.focus?.({ preventScroll: true });
      card.scrollIntoView({ behavior: window.matchMedia?.('(prefers-reduced-motion: reduce)').matches ? 'instant' : 'smooth', block: 'center' });
      card.classList.add('is-linked-draft');
      return;
    }
    if (linkedWhatsAppDraftTimer || linkedWhatsAppDraftAttempts >= 20) return;
    linkedWhatsAppDraftAttempts++;
    linkedWhatsAppDraftTimer = setTimeout(() => { linkedWhatsAppDraftTimer = null; openLinkedWhatsAppDraft(); }, 350);
  }
  window.addEventListener('hashchange', openLinkedWhatsAppDraft);
  const dateLabel = value => {
    const date = new Date(`${value}T00:00:00.000Z`);
    return Number.isFinite(date.getTime()) ? new Intl.DateTimeFormat('en-NG', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'Africa/Lagos' }).format(date) : value;
  };
  const dateTimeLabel = value => {
    const date = new Date(value);
    return Number.isFinite(date.getTime()) ? new Intl.DateTimeFormat('en-NG', { day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit', timeZone: 'Africa/Lagos' }).format(date) : 'time unavailable';
  };
  function updateTodayBadge() {
    const count = window.SunwiseTodayQueue.buildTodayQueue({ projects: db.projects, invoices: activeInvoices() }).length + whatsappInboxCount + leadOfferCount;
    const badge = document.querySelector('#today-count');
    if (badge) {
      badge.textContent = count ? String(count) : '';
      badge.title = count + ' open actions and inbox groups';
      badge.setAttribute('aria-label', count + ' open actions and inbox groups');
    }
  }
  function todayView() {
    const today = window.SunwiseTodayQueue.lagosDate();
    const tasks = window.SunwiseTodayQueue.buildTodayQueue({ projects: db.projects, invoices: activeInvoices(), today });
    const connectedWorkspace = apiMode && activeInstaller;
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
    const inboxPanels = connectedWorkspace ? `
      <section class="panel today-whatsapp-panel"><div class="panel-head"><h2 class="panel-title">WhatsApp messages</h2></div><div id="today-whatsapp-inbox" class="today-whatsapp-inbox"><div class="empty-state">Loading messages…</div></div></section>
      <section class="panel today-lead-offers-panel" id="today-lead-offers-panel" hidden><div class="panel-head"><div><div class="panel-title">Installer requests</div><div class="panel-subtitle">Customer contact details are shared only with the first installer who accepts a request.</div></div></div><div id="today-lead-offers"><div class="empty-state">Checking for matched installer requests…</div></div></section>
      <section class="panel today-agent-drafts-panel" hidden><div class="panel-head"><h2 class="panel-title">Sunwise drafts</h2></div><div id="today-agent-drafts"></div></section>` : '';
    return `${pageHead('', 'Today', 'Messages and actions that need your attention.', '<button class="button-primary" data-action="new-project">＋ New project</button>')}
      ${tasks.length ? `<section class="panel today-queue-panel"><div class="panel-head"><h2 class="panel-title">Actions · ${tasks.length}</h2></div><div class="today-queue">${actions}</div></section>` : ''}${inboxPanels}`;
  }

  function renderAgentDrafts(drafts) {
    const slot = document.querySelector('#today-agent-drafts');
    if (!slot) return;
    const agentDrafts = Array.isArray(drafts) ? drafts : [];
    const panel = slot.closest('.today-agent-drafts-panel');
    if (panel) panel.hidden = agentDrafts.length === 0;
    if (!agentDrafts.length) {
      slot.innerHTML = '<div class="empty-state">No open Sunwise quotation drafts. Prepared changes will stay here until you review and save or discard them.</div>';
      return;
    }
    slot.innerHTML = `<div class="today-agent-drafts">${agentDrafts.map(draft => {
      const action = draft.canConfirmSavedQuote
        ? `<button type="button" class="button-primary" data-action="confirm-agent-draft" data-id="${esc(draft.id)}" data-project-id="${esc(draft.projectId)}" data-base-revision="${esc(draft.baseRevision)}">Confirm saved quote</button>`
        : draft.canReview
          ? `<button type="button" class="button-secondary" data-action="review-agent-draft" data-id="${esc(draft.id)}">Review quote</button>`
          : '<small>This project changed after the draft was prepared. Prepare a fresh suggestion from the latest quote.</small>';
      const discard = draft.canConfirmSavedQuote ? '' : `<button type="button" class="button-quiet" data-action="discard-agent-draft" data-id="${esc(draft.id)}">Discard</button>`;
      return `<article class="today-agent-draft"><div><strong>${esc(draft.projectName)}</strong><small>Quotation draft · ${money(draft.proposedTotal)} · prepared ${esc(dateLabel(String(draft.createdAt || '').slice(0, 10)))}</small></div><div class="today-agent-draft-actions">${action}${discard}</div></article>`;
    }).join('')}</div>`;
  }

  async function refreshAgentDrafts() {
    const slot = document.querySelector('#today-agent-drafts');
    if (!slot || currentView !== 'today' || portalMode || !activeInstaller) return;
    if (!apiMode) { renderAgentDrafts([]); return; }
    const installerId = activeInstaller.id;
    try {
      const response = await fetch('/api/agent/drafts', { credentials: 'same-origin', cache: 'no-store' });
      if (activeInstaller?.id !== installerId || document.querySelector('#today-agent-drafts') !== slot) return;
      if (response.status === 403) { renderAgentDrafts([]); return; }
      const result = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(result.error || 'Saved drafts are unavailable.');
      if (activeInstaller?.id !== installerId || document.querySelector('#today-agent-drafts') !== slot) return;
      renderAgentDrafts(result.drafts);
    } catch {
      if (slot.isConnected) {
        const panel = slot.closest('.today-agent-drafts-panel');
        if (panel) panel.hidden = false;
        slot.innerHTML = '<div class="empty-state">Saved drafts could not be loaded. Reopen Today to try again.</div>';
      }
    }
  }

  function renderLeadOffers(offers, enabled = true) {
    const panel = document.querySelector('#today-lead-offers-panel');
    const slot = document.querySelector('#today-lead-offers');
    if (!panel || !slot) return;
    const rows = Array.isArray(offers) ? offers : [];
    panel.hidden = !enabled || rows.length === 0;
    leadOfferCount = rows.length;
    updateTodayBadge();
    slot.innerHTML = rows.length ? `<div class="today-agent-drafts">${rows.map(offer => `<article class="today-agent-draft"><div><strong>${esc(offer.city)} · ${esc(offer.stateCode)}</strong><small>${esc(offer.summary?.dailyEnergyKwh)} kWh/day · ${esc(offer.summary?.backupHours)} backup hours · Round ${esc(offer.round)}</small><small>Offer expires ${esc(dateTimeLabel(offer.offerExpiresAt))} WAT</small></div><div class="today-agent-draft-actions"><button type="button" class="button-primary" data-action="respond-lead-offer" data-id="${esc(offer.id)}" data-decision="accept">Accept request</button><button type="button" class="button-quiet" data-action="respond-lead-offer" data-id="${esc(offer.id)}" data-decision="decline">Decline</button></div></article>`).join('')}</div>`
      : '<div class="empty-state">No installer requests need a response right now.</div>';
  }

  async function refreshLeadOffers() {
    const slot = document.querySelector('#today-lead-offers');
    if (!slot || currentView !== 'today' || portalMode || !activeInstaller || !apiMode || leadRoutingUnavailable) return;
    const installerId = activeInstaller.id;
    try {
      const response = await fetch('/api/installer/lead-offers', { credentials: 'same-origin', cache: 'no-store' });
      const result = await response.json().catch(() => ({}));
      if (activeInstaller?.id !== installerId || document.querySelector('#today-lead-offers') !== slot) return;
      if (response.status === 404 && result.error) { leadRoutingUnavailable = true; renderLeadOffers([], false); return; }
      if (!response.ok) throw new Error(result.error || 'Installer requests are unavailable.');
      renderLeadOffers(result.offers, result.enabled !== false);
    } catch {
      if (slot.isConnected) {
        const panel = document.querySelector('#today-lead-offers-panel');
        if (panel) panel.hidden = false;
        slot.innerHTML = '<div class="empty-state">Installer requests could not be loaded. Reopen Today to try again.</div>';
      }
    }
  }

  function renderWhatsAppInbox(data, force = false) {
    const slot = document.querySelector('#today-whatsapp-inbox');
    if (!slot) return;
    if (!data.receiveConfigured) {
      whatsappInboxCount = 0;
      updateTodayBadge();
      slot.innerHTML = '<div class="empty-state">WhatsApp intake is not connected yet. Configure the Meta Cloud API webhook and verify the app before messages can arrive.</div>';
      return;
    }
    const consent = !!data.aiConsentAccepted;
    const otherClaims = Number(data.competingPhoneClaims) || 0;
    const phoneLinkMessage = otherClaims > 0
      ? `This number is also verified on ${otherClaims === 1 ? 'one other workspace' : `${otherClaims} other workspaces`}.`
      : 'This verified number is waiting to be linked to this workspace.';
    const phoneNotice = data.phoneLink === 'review'
      ? `<div class="notice"><p>${phoneLinkMessage}</p>${data.phoneLinkSmsAvailable
        ? '<button type="button" class="button-secondary" data-action="link-whatsapp-phone">Link WhatsApp here</button>'
        : '<p>Contact Sunwise support to review the phone link. SMS verification is unavailable.</p>'}</div>`
      : data.phoneLink === 'verify'
        ? '<p class="notice">Verify the business phone you send WhatsApp messages from in Account settings.</p>'
        : '';
    const autoDraftEnabled = !!data.autoDraftEnabled;
    const automaticDraftMarkup = consent ? `<div class="today-wa-auto-draft"><p><strong>Automatic mode is optional.</strong> Prepare surveys and draft quotes from your verified WhatsApp phone. Review and approve quotes before receiving a PDF.</p><button type="button" class="${autoDraftEnabled ? 'button-quiet' : 'button-secondary'}" data-action="toggle-whatsapp-auto-draft" data-enabled="${autoDraftEnabled ? 'true' : 'false'}" ${!data.autoDraftAvailable ? 'disabled title="Configure WhatsApp intake and replies, an AI provider, a public workspace URL, and a verified business phone first."' : ''}>${autoDraftEnabled ? 'Turn off automatic drafts' : 'Turn on automatic drafts'}</button>${data.autoDraftAvailable ? '' : '<small>Automatic drafts need WhatsApp intake and replies, an AI provider, a public workspace URL, and a verified business phone.</small>'}</div>` : '';
    const consentMarkup = `<section class="today-wa-ai-consent" aria-label="WhatsApp AI processing consent"><div><strong>AI survey drafts and command suggestions</strong><p>With consent, selected messages and limited project, inventory and selling-price details may be sent to the configured AI provider. Messages are sent as written. Private account details, costs, IDs, payments and journal photos are excluded from workspace context. Revoking consent removes saved AI drafts and proposals.</p>${data.aiConfigured ? '' : '<small>WhatsApp AI assistance is unavailable until an AI provider key is configured.</small>'}${automaticDraftMarkup}</div><button type="button" class="${consent ? 'button-quiet' : 'button-secondary'}" data-action="${consent ? 'revoke-whatsapp-ai' : 'enable-whatsapp-ai'}" ${!data.aiConfigured && !consent ? 'disabled title="Configure the AI provider first."' : ''}>${consent ? 'Revoke AI consent' : 'Enable WhatsApp AI'}</button></section>`;
    if (!force && lastInboxData && slot.querySelector('.today-chat-filters') &&
        JSON.stringify(lastInboxData) === JSON.stringify(data)) return;
    lastInboxData = data;
    const openThreads = new Set([...slot.querySelectorAll('[data-chat-thread][open]')].map(node => node.dataset.chatThread));
    const settingsOpen = !!slot.querySelector('.today-inbox-settings[open]');
    const messages = Array.isArray(data.messages) ? data.messages : [];
    const groups = new Map();
    const knownConversations = new Map(messages.filter(item => item.quoteConversationId && item.surveyDraft?.projectId)
      .map(item => [item.surveyDraft.projectId, item.quoteConversationId]));
    const seen = new Set();
    for (const item of [...messages].sort((a, b) => Date.parse(b.receivedAt) - Date.parse(a.receivedAt))) {
      if (seen.has(item.id)) continue;
      seen.add(item.id);
      const projectId = item.surveyDraft?.projectId;
      const conversationId = item.quoteConversationId || knownConversations.get(projectId);
      const groupKey = conversationId ? 'quote:' + conversationId : projectId ? 'project:' + projectId : 'unassigned';
      const group = groups.get(groupKey) || [];
      group.push(item);
      groups.set(groupKey, group);
    }
    whatsappInboxMessageOrder = messages.map(item => item.id);
    const availableIds = new Set(whatsappInboxMessageOrder);
    for (const id of selectedWhatsAppMessageIds) if (!availableIds.has(id)) selectedWhatsAppMessageIds.delete(id);
    window.__sunwiseWhatsAppSurveyDrafts = Object.fromEntries(messages.filter(item => item.surveyDraft?.draft).map(item => [item.id, {
      draft: item.surveyDraft.draft,
      projectId: item.surveyDraft.projectId || null,
      wattageDefaults: Array.isArray(item.surveyDraft.wattageDefaults) ? item.surveyDraft.wattageDefaults : []
    }]));
    window.__sunwiseWhatsAppCommandActions = Object.fromEntries(messages.filter(item => item.commandDraft).map(item => [item.id, item.commandDraft]));
    const needsReview = group => group.some(item => item.status !== 'reviewed');
    whatsappInboxCount = [...groups.values()].filter(needsReview).length;
    updateTodayBadge();
    if (!messages.length) {
      slot.innerHTML = `<div class="empty-state">No WhatsApp messages yet.</div><details class="today-inbox-settings"><summary>WhatsApp settings</summary>${phoneNotice}${consentMarkup}</details>`;
      return;
    }
    const selectedCount = selectedWhatsAppMessageIds.size;
    const batchToolbar = consent ? `<div class="today-wa-batch-toolbar" ${selectedCount ? '' : 'hidden'}><div><strong>Selected messages</strong><small data-wa-selected-count>${selectedCount} selected</small></div><button type="button" class="button-secondary" data-action="prepare-whatsapp-batch" ${selectedCount ? '' : 'disabled'}>Prepare survey</button></div>` : '';
    const renderMessage = (item, superseded = false) => {
      const stamp = Date.parse(item.receivedAt || '');
      const when = Number.isFinite(stamp) ? new Date(stamp).toLocaleString('en-NG', { dateStyle: 'medium', timeStyle: 'short', timeZone: 'Africa/Lagos' }) : 'Received';
      const survey = item.surveyDraft?.draft;
      const command = item.commandDraft;
      const autoStatus = item.autoSurveyDraft?.status;
      const autoStatusText = autoStatus === 'queued' ? (item.autoSurveyDraft.retryScheduled
        ? 'Automatic preparation will retry. You can follow the result here.' : 'Automatic draft is queued.')
        : autoStatus === 'extracting' ? 'Sunwise is preparing an automatic survey draft…'
          : autoStatus === 'replying' ? 'Draft ready; Sunwise is sending the review link…'
            : autoStatus === 'complete' && item.autoSurveyDraft?.replyStatus === 'accepted' ? 'Draft ready; WhatsApp accepted the review link.'
              : autoStatus === 'complete' && item.autoSurveyDraft?.replyStatus === 'sent' ? 'Draft ready; WhatsApp sent the review link.'
                : autoStatus === 'complete' && item.autoSurveyDraft?.replyStatus === 'delivered' ? 'Draft ready; WhatsApp delivered the review link.'
                  : autoStatus === 'complete' && item.autoSurveyDraft?.replyStatus === 'read' ? 'Draft ready; the review link was read on WhatsApp.'
                    : autoStatus === 'complete' && item.autoSurveyDraft?.replyStatus === 'failed' ? 'Draft ready; WhatsApp reported that the review link was not delivered.'
                      : autoStatus === 'complete' ? 'Draft is ready here. WhatsApp could not confirm delivery of the review link.'
                : autoStatus === 'failed' ? 'Automatic preparation failed. You can prepare a draft manually.'
                  : autoStatus === 'expired' ? 'The WhatsApp reply window expired before automatic preparation finished.' : '';
      const autoStatusMarkup = autoStatusText ? `<small class="today-wa-auto-status" role="status">${esc(autoStatusText)}</small>` : '';
      const backupWindow = survey?.backupWindow;
      const backupWindowKnown = Number.isInteger(backupWindow?.start) && backupWindow.start >= 0 && backupWindow.start <= 23
        && Number.isInteger(backupWindow?.end) && backupWindow.end >= 0 && backupWindow.end <= 24;
      const backupWindowMarkup = backupWindowKnown
        ? `<p>Backup window stated: ${String(backupWindow.start).padStart(2, '0')}:00–${String(backupWindow.end).padStart(2, '0')}:00. Confirm it in the survey.</p>`
        : '<small>Backup window not stated. The survey form default will be used until you set or confirm the start and end times.</small>';
      const sizing = item.surveyDraft?.sizing;
      const sizingMarkup = sizing ? `<p><strong>Preliminary size</strong> · ${esc(sizing.energy)} kWh/day · battery ${esc(sizing.battery)} kWh · inverter ${esc(sizing.inverter)} kVA · solar array ${esc(sizing.pv)} kW. Confirm the design and component compatibility before quoting.</p>` : '';
      const wattageDefaults = Array.isArray(item.surveyDraft?.wattageDefaults) ? item.surveyDraft.wattageDefaults : [];
      const wattageDefaultsMarkup = wattageDefaults.length
        ? `<small>Suggested from your previous survey history: ${wattageDefaults.map(value => `${esc(value.applianceName)} ${esc(value.watts)} W (${esc(value.sourceProjectName)})`).join('; ')}. Verify before using.</small>` : '';
      const surveyMarkup = survey ? `<div class="today-wa-survey-draft"><strong>AI survey draft · review required</strong><p>${esc(survey.customerName || 'Customer name not stated')}${survey.city || survey.state ? ` · ${esc([survey.city, survey.state].filter(Boolean).join(', '))}` : ''}</p>${backupWindowMarkup}${survey.appliances?.length ? `<ul>${survey.appliances.map(appliance => `<li>${appliance.qty == null ? 'Quantity not stated' : `× ${esc(appliance.qty)}`} ${esc(appliance.name)} · ${appliance.watts == null ? 'Wattage unknown' : `${esc(appliance.watts)} W`} · ${appliance.hoursPerDay == null ? 'Daily hours unknown' : `${esc(appliance.hoursPerDay)} h/day`} · ${appliance.backupHours == null ? 'Backup hours unknown' : `${esc(appliance.backupHours)} h backup`}</li>`).join('')}</ul>` : '<p>No appliance quantities were confidently identified. Add the survey details manually.</p>'}${wattageDefaultsMarkup}${sizingMarkup}${item.surveyDraft.missing?.length ? `<small>Still needed: ${esc(item.surveyDraft.missing.join(', '))}.</small>` : '<small>Confirm every detail before creating a project.</small>'}<small>Prepared from ${Number(item.surveyDraft.sourceMessageCount) || 1} selected message${(Number(item.surveyDraft.sourceMessageCount) || 1) === 1 ? '' : 's'}.</small><div class="today-wa-draft-actions"><button type="button" class="button-secondary" data-action="use-whatsapp-survey-draft" data-id="${esc(item.id)}">Review in new survey</button></div></div>` : '';
      const commandReplyLabel = ({ not_sent: 'The review link was not sent. Open and review the response here.', sending: 'Sending the review link to WhatsApp…', accepted: 'WhatsApp accepted the review link', sent: 'WhatsApp sent the review link', delivered: 'WhatsApp delivered the review link', read: 'The review link was read on WhatsApp', failed: 'WhatsApp could not confirm the review link was sent' })[command?.replyStatus];
      const commandMarkup = command ? `<div class="today-wa-survey-draft today-wa-command-draft"><strong>Sunwise response · review required</strong><p>${esc(command.answer)}</p>${commandReplyLabel ? `<small role="status">${esc(commandReplyLabel)}</small>` : ''}${command.action ? `<div class="today-wa-draft-actions"><button type="button" class="button-secondary" data-action="run-whatsapp-command-action" data-id="${esc(item.id)}">${esc(command.action.label || 'Review suggested step')}</button></div>` : command.redeemed ? '<small>This suggestion was opened. Continue in the quote or account review workflow.</small>' : '<small>No action was prepared. Clarify the request in a new WhatsApp message.</small>'}<small>This response is available for 15 minutes. Nothing is saved until you review and confirm in Sunwise.</small></div>` : '';
      const selectMarkup = consent ? `<label class="today-wa-select"><input type="checkbox" data-wa-select-id="${esc(item.id)}" ${selectedWhatsAppMessageIds.has(item.id) ? 'checked' : ''}><span>Include in survey draft</span></label>` : '';
      const prepare = consent && !survey && !['queued', 'extracting', 'replying'].includes(autoStatus) ? `<button type="button" class="button-secondary" data-action="prepare-whatsapp-survey" data-id="${esc(item.id)}">Prepare survey draft with AI</button>` : '';
      const prepareCommand = consent && !command ? `<button type="button" class="button-secondary" data-action="prepare-whatsapp-command" data-id="${esc(item.id)}">Ask Sunwise about this message</button>` : '';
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
      return `<article id="whatsapp-message-${esc(item.id)}" class="today-whatsapp-message"><div class="today-whatsapp-message-head"><strong>${superseded ? 'Earlier message' : item.status === 'reviewed' ? 'Reviewed' : 'Needs review'}</strong><small>${esc(when)}</small></div><p>${esc(item.message)}</p>${acknowledgementMarkup}${autoStatusMarkup}${commandMarkup}${surveyMarkup}${superseded ? '' : prepare}<details class="today-message-tools"><summary>Message actions</summary>${selectMarkup}<div class="today-wa-message-actions">${superseded ? prepare : ''}${prepareCommand}${retryAcknowledgement}${markReviewed}</div></details></article>`;
    };
    const filters = `<div class="today-chat-filters" aria-label="Filter inbox">
      ${[['open','Needs review'],['all','All'],['reviewed','Reviewed']].map(([key,label]) =>
        `<button type="button" data-wa-filter="${key}" aria-pressed="${inboxFilter === key}">${label}</button>`).join('')}
    </div>`;
    const threads = [...groups.entries()].filter(([,group]) =>
      inboxFilter === 'all' || (inboxFilter === 'open' ? needsReview(group) : !needsReview(group)));
    const cards = threads.map(([key, group]) => {
      const [latest, ...history] = group;
      const customer = group.find(item => item.surveyDraft?.draft?.customerName)?.surveyDraft?.draft?.customerName;
      const title = customer || (key === 'unassigned' ? 'Unassigned messages' : 'Survey conversation');
      const pending = needsReview(group);
      const preview = String(latest.message || '').replace(/\s+/g, ' ').slice(0, 110);
      const prior = history.length ? `<details class="today-wa-history"><summary>${history.length} earlier ${history.length === 1 ? 'message' : 'messages'}</summary>
        ${[...history].reverse().map(item => renderMessage(item, true)).join('')}</details>` : '';
      return `<details class="today-chat-thread" data-chat-thread="${esc(key)}" ${openThreads.has(key) ? 'open' : ''}>
        <summary><span class="today-chat-heading"><strong>${esc(title)}</strong><small class="${pending ? 'chat-pending' : ''}">${pending ? 'Needs review' : 'Reviewed'}</small></span>
        <span class="today-chat-preview">${esc(preview || 'Message')}</span><span class="today-chat-meta">${group.length} ${group.length === 1 ? 'message' : 'messages'} · ${esc(dateTimeLabel(latest.receivedAt))}</span></summary>
        <div class="today-chat-body">${prior}${renderMessage(latest)}</div></details>`;
    }).join('');
    slot.innerHTML = filters + batchToolbar + (cards || '<div class="empty-state">No conversations in this view.</div>') +
      `<details class="today-inbox-settings" ${settingsOpen ? 'open' : ''}><summary>WhatsApp settings</summary>${phoneNotice}${consentMarkup}</details>`;
  }

  document.addEventListener('click', event => {
    const filter = event.target.closest('[data-wa-filter]');
    if (!filter || !lastInboxData) return;
    inboxFilter = filter.dataset.waFilter;
    renderWhatsAppInbox(lastInboxData, true);
  });

  async function refreshWhatsAppInbox() {
    const slot = document.querySelector('#today-whatsapp-inbox');
    if (!slot || currentView !== 'today' || portalMode || !activeInstaller) return;
    if (!apiMode) return renderWhatsAppInbox({ receiveConfigured: false, messages: [] });
    const installerId = activeInstaller.id;
    try {
      const response = await fetch('/api/whatsapp/inbox', { credentials: 'same-origin', cache: 'no-store' });
      if (!response.ok) throw new Error('Inbox unavailable');
      const data = await response.json();
      if (activeInstaller?.id !== installerId || document.querySelector('#today-whatsapp-inbox') !== slot) return;
      renderWhatsAppInbox(data);
      openLinkedWhatsAppDraft();
      updateTodayBadge();
    } catch {
      slot.innerHTML = '<div class="empty-state">WhatsApp messages could not be loaded. Reopen Today to try again.</div>';
    }
  }

  function renderWhatsAppSetup(slot, data) {
    const { state, smsAvailable, phoneHint, displayNumber } = data;
    slot.hidden = state === 'connected';
    const number = displayNumber === '+2349113391992' ? '+234 911 339 1992' : displayNumber;
    const chat = /^\+[1-9]\d{7,14}$/.test(displayNumber || '')
      ? 'https://wa.me/' + displayNumber.slice(1) + '?text=' + encodeURIComponent('Hi Sunwise') : '';
    const openChat = chat
      ? `<a class="button-primary" href="${esc(chat)}" target="_blank" rel="noopener noreferrer">Open WhatsApp</a>` : '';
    const refresh = '<button type="button" class="button-secondary" data-action="refresh-whatsapp-setup">Check connection</button>';
    const settings = '<button type="button" class="button-secondary" data-action="account-settings">Open account settings</button>';
    const details = {
      'verify-account': ['Finish account verification to connect WhatsApp.', settings],
      'verify-phone': ['Verify the number you use to send WhatsApp messages. Sunwise will send you an SMS code.',
        smsAvailable ? '<button type="button" class="button-primary" data-action="verify-whatsapp-phone">Verify my number</button>' : settings],
      relink: ['Confirm by SMS that messages from your verified number should go to this workspace.',
        smsAvailable ? '<button type="button" class="button-primary" data-action="link-whatsapp-phone">Link WhatsApp here</button>' : settings],
      'send-message': [`Open the chat with ${esc(number)} and send “Hi Sunwise” from your verified number ending in ${esc(phoneHint)}. This card updates when Sunwise receives it.`, openChat + refresh],
      connected: [`Sunwise received a message from your verified number ending in ${esc(phoneHint)}. Open WhatsApp to start a survey.`, openChat + '<button type="button" class="button-secondary" data-view="today">View messages</button>'],
      unavailable: ['The WhatsApp connection is temporarily unavailable. Try again later.', refresh]
    }[state];
    if (!details) return;
    const [description, actions] = details;
    slot.innerHTML = `<h2 id="whatsapp-setup-title">${state === 'connected' ? 'WhatsApp connected' : 'Set up WhatsApp'}</h2>
      <p>${state === 'verify-phone' && !smsAvailable ? 'SMS verification is temporarily unavailable. You can check your phone settings.' : description}</p>
      <div class="inline-actions whatsapp-setup-actions">${actions}</div>`;
  }

  let whatsappSetupRequest = null;
  async function refreshWhatsAppSetup() {
    const slot = document.querySelector('#whatsapp-setup');
    if (!slot || currentView !== 'home' || !activeInstaller || !apiMode || portalMode || document.hidden) return;
    if (whatsappSetupRequest === slot) return;
    whatsappSetupRequest = slot;
    const installerId = activeInstaller.id;
    const current = () => activeInstaller?.id === installerId && document.querySelector('#whatsapp-setup') === slot;
    try {
      const response = await fetch('/api/whatsapp/setup', { credentials: 'same-origin', cache: 'no-store' });
      if (!response.ok) throw new Error('Setup status unavailable');
      const data = await response.json();
      if (!current()) return;
      const signature = JSON.stringify(data);
      if (slot.dataset.setupStatus !== signature) {
        renderWhatsAppSetup(slot, data);
        slot.dataset.setupStatus = signature;
      }
      slot.dataset.awaitingMessage = String(data.state === 'send-message');
    } catch {
      if (current() && !slot.dataset.setupStatus) renderWhatsAppSetup(slot, { state: 'unavailable' });
    } finally {
      if (whatsappSetupRequest === slot) whatsappSetupRequest = null;
    }
  }

  function openWhatsAppPhoneLink(verify = false) {
    if (!activeInstaller) return;
    const installerId = activeInstaller.id;
    const kind = verify ? 'phone' : 'whatsapp-link';
    const prompt = verify ? 'Enter the number you use to send WhatsApp messages.'
      : 'Sunwise texts a code to your verified business phone. Previous messages remain in their original workspace.';
    showModal(verify ? 'Verify your WhatsApp number' : 'Link WhatsApp here', prompt, `
      <form id="whatsapp-phone-link-form">
        ${verify ? `<label class="form-field"><span>WhatsApp phone number</span>
          <input name="phone" type="tel" autocomplete="tel" required placeholder="+234..." value="${esc(activeInstaller.businessProfile?.phone || '')}"></label>` : ''}
        <button type="button" class="button-secondary" name="sendCode">Send SMS code</button>
        <div class="whatsapp-phone-link-code" hidden>
          <label class="form-field"><span>Six-digit code</span><input name="code" type="text" inputmode="numeric" autocomplete="one-time-code" pattern="[0-9]{6}" maxlength="6" required disabled></label>
          <button type="submit" class="button-primary">${verify ? 'Verify number' : 'Confirm WhatsApp link'}</button>
        </div>
        <p role="status" aria-live="polite"></p>
      </form>`);
    const form = document.querySelector('#whatsapp-phone-link-form');
    const { sendCode: send, code, phone } = form.elements;
    const confirm = form.querySelector('button[type="submit"]');
    const status = form.querySelector('[role="status"]');
    const isCurrent = () => form.isConnected && activeInstaller?.id === installerId;
    async function link(operation) {
      if (!isCurrent() || send.disabled) return;
      if (phone && !phone.reportValidity()) return;
      const body = { ...(phone ? { phone: phone.value } : {}), ...(operation === 'confirm' ? { code: code.value } : {}) };
      send.disabled = confirm.disabled = true;
      if (phone) phone.readOnly = true;
      status.textContent = operation === 'request' ? 'Sending code…' : 'Confirming number…';
      try {
        const response = await fetch(`/api/account/verification/${kind}/${operation}`, {
          method: 'POST', credentials: 'same-origin', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body)
        });
        const result = await response.json().catch(() => ({}));
        if (!isCurrent()) return;
        if (!response.ok) throw new Error(result.error || 'Could not verify the number. Please try again.');
        if (operation === 'confirm') {
          if (verify) Object.assign(activeInstaller, { businessProfile: result.businessProfile, contactVerification: result.contactVerification });
          closeModal();
          toast(verify ? 'Phone verified. Open WhatsApp to send a test message.' : 'Phone linked. Open WhatsApp to send a test message.');
          await Promise.all([refreshWhatsAppSetup(), refreshWhatsAppInbox()]);
          return;
        }
        status.textContent = result.message;
        send.textContent = 'Resend code';
        code.disabled = false;
        code.closest('.whatsapp-phone-link-code').hidden = false;
        code.value = '';
        code.focus();
      } catch (error) {
        if (isCurrent()) status.textContent = error.message;
      } finally {
        if (isCurrent()) {
          send.disabled = confirm.disabled = false;
          if (phone) phone.readOnly = false;
        }
      }
    }
    send.addEventListener('click', () => link('request'));
    form.addEventListener('submit', event => {
      event.preventDefault();
      if (!code.disabled) link('confirm');
    });
  }

  window.SunwiseAppHandlers.extend('render', next => function (...args) {
    const result = next(...args);
    if (currentView === 'home' && activeInstaller && apiMode && !portalMode) {
      document.querySelector('#app-content .stats-grid')?.insertAdjacentHTML('beforebegin',
        '<section id="whatsapp-setup" class="panel whatsapp-setup" aria-labelledby="whatsapp-setup-title" aria-live="polite"><h2 id="whatsapp-setup-title">Set up WhatsApp</h2><p>Checking your connection…</p></section>');
      refreshWhatsAppSetup();
    }
    if (currentView === 'today' && !portalMode) {
      const root = document.querySelector('#app-content');
      if (root) root.innerHTML = todayView();
      const crumb = document.querySelector('#crumb-current');
      if (crumb) crumb.textContent = 'Today';
      refreshWhatsAppInbox();
      refreshAgentDrafts();
      refreshLeadOffers();
      openLinkedWhatsAppDraft();
    }
    updateTodayBadge();
    return result;
  });

  document.addEventListener('click', async event => {
    if (event.target.closest('[data-action="refresh-whatsapp-setup"]')) {
      await refreshWhatsAppSetup();
      return;
    }
    if (event.target.closest('[data-action="verify-whatsapp-phone"]')) {
      openWhatsAppPhoneLink(true);
      return;
    }
    if (event.target.closest('[data-action="link-whatsapp-phone"]')) {
      openWhatsAppPhoneLink();
      return;
    }
    const leadOfferAction = event.target.closest('[data-action="respond-lead-offer"]');
    if (leadOfferAction) {
      leadOfferAction.disabled = true;
      try {
        const decision = leadOfferAction.dataset.decision;
        const response = await fetch(`/api/installer/lead-offers/${encodeURIComponent(leadOfferAction.dataset.id)}/${decision}`, {
          method: 'POST', credentials: 'same-origin', headers: { 'Content-Type': 'application/json' }, body: '{}'
        });
        const result = await response.json().catch(() => ({}));
        if (!response.ok) throw new Error(result.error || 'Could not respond to this installer request.');
        if (decision === 'accept') {
          const workspaceResponse = await fetch('/api/workspace', { credentials: 'same-origin', cache: 'no-store' });
          const workspace = await workspaceResponse.json().catch(() => ({}));
          if (!workspaceResponse.ok) throw new Error(workspace.error || 'The accepted request was saved, but the project list could not refresh.');
          db = normalizeWorkspaceState(workspace.workspace);
          apiVersion = workspace.version;
          toast('Request accepted. A survey project is ready in Projects.');
          render();
        } else {
          toast('Request declined.');
          await refreshLeadOffers();
        }
      } catch (error) { toast(error.message || 'Could not respond to this installer request.', true); }
      finally { if (leadOfferAction.isConnected) leadOfferAction.disabled = false; }
      return;
    }
    const reviewAgentDraft = event.target.closest('[data-action="review-agent-draft"]');
    const discardAgentDraft = event.target.closest('[data-action="discard-agent-draft"]');
    const confirmAgentDraft = event.target.closest('[data-action="confirm-agent-draft"]');
    if (reviewAgentDraft) {
      reviewAgentDraft.disabled = true;
      try {
        const response = await fetch(`/api/agent/drafts/${encodeURIComponent(reviewAgentDraft.dataset.id)}`, { credentials: 'same-origin', cache: 'no-store' });
        const result = await response.json().catch(() => ({}));
        if (!response.ok) throw new Error(result.error || 'This quotation draft is unavailable.');
        const payload = result.payload;
        if (result.kind !== 'quote' || !payload?.projectId || !Array.isArray(payload.items) || !Number.isInteger(payload.baseRevision)) throw new Error('The quotation draft is incomplete.');
        editQuoteModal(payload.projectId, payload.items, payload.baseRevision, result.id);
      } catch (error) { toast(error.message || 'Could not open this quotation draft.', true); }
      finally { if (reviewAgentDraft.isConnected) reviewAgentDraft.disabled = false; }
      return;
    }
    if (discardAgentDraft) {
      discardAgentDraft.disabled = true;
      try {
        const response = await fetch(`/api/agent/drafts/${encodeURIComponent(discardAgentDraft.dataset.id)}/discard`, { method: 'POST', credentials: 'same-origin', headers: { 'Content-Type': 'application/json' }, body: '{}' });
        const result = await response.json().catch(() => ({}));
        if (!response.ok) throw new Error(result.error || 'Could not discard this draft.');
        toast('Sunwise quotation draft discarded.');
        await refreshAgentDrafts();
      } catch (error) { toast(error.message || 'Could not discard this draft.', true); }
      finally { if (discardAgentDraft.isConnected) discardAgentDraft.disabled = false; }
      return;
    }
    if (confirmAgentDraft) {
      confirmAgentDraft.disabled = true;
      try {
        const response = await fetch(`/api/agent/drafts/${encodeURIComponent(confirmAgentDraft.dataset.id)}/confirm`, {
          method: 'POST', credentials: 'same-origin', headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ projectId: confirmAgentDraft.dataset.projectId, baseRevision: Number(confirmAgentDraft.dataset.baseRevision) })
        });
        const result = await response.json().catch(() => ({}));
        if (!response.ok) throw new Error(result.error || 'Could not confirm the saved quote.');
        toast('Saved quote confirmed and draft closed.');
        await refreshAgentDrafts();
      } catch (error) { toast(error.message || 'Could not confirm the saved quote.', true); }
      finally { if (confirmAgentDraft.isConnected) confirmAgentDraft.disabled = false; }
      return;
    }
    const enable = event.target.closest('[data-action="enable-whatsapp-ai"]');
    const revoke = event.target.closest('[data-action="revoke-whatsapp-ai"]');
    const toggleAutoDraft = event.target.closest('[data-action="toggle-whatsapp-auto-draft"]');
    const prepare = event.target.closest('[data-action="prepare-whatsapp-survey"]');
    const prepareCommand = event.target.closest('[data-action="prepare-whatsapp-command"]');
    const runCommand = event.target.closest('[data-action="run-whatsapp-command-action"]');
    const prepareBatch = event.target.closest('[data-action="prepare-whatsapp-batch"]');
    const useDraft = event.target.closest('[data-action="use-whatsapp-survey-draft"]');
    if (prepareCommand) {
      prepareCommand.disabled = true;
      const finish = SunwiseFeedback.beginButton(prepareCommand, 'Preparing response…');
      try {
        const response = await fetch(`/api/whatsapp/inbox/${encodeURIComponent(prepareCommand.dataset.id)}/prepare-command`, {
          method: 'POST', credentials: 'same-origin', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({})
        });
        const result = await response.json().catch(() => ({}));
        if (!response.ok) throw new Error(result.error || 'Could not prepare a WhatsApp response.');
        toast('Sunwise response is ready for review.');
        await refreshWhatsAppInbox();
      } catch (error) {
        toast(error.message || 'Could not prepare a WhatsApp response.', true);
      } finally { finish(); if (prepareCommand.isConnected) prepareCommand.disabled = false; }
      return;
    }
    if (runCommand) {
      const command = window.__sunwiseWhatsAppCommandActions?.[runCommand.dataset.id];
      if (!command?.action || typeof window.runSunwiseWhatsAppCommandAction !== 'function') return toast('This suggestion is unavailable. Prepare it again from the WhatsApp inbox.', true);
      await window.runSunwiseWhatsAppCommandAction(runCommand.dataset.id, command.action);
      await refreshWhatsAppInbox();
      return;
    }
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
    if (toggleAutoDraft) {
      const enabled = toggleAutoDraft.dataset.enabled !== 'true';
      toggleAutoDraft.disabled = true;
      const finish = SunwiseFeedback.beginButton(toggleAutoDraft, enabled ? 'Enabling…' : 'Turning off…');
      try {
        const response = await fetch('/api/whatsapp/auto-draft', {
          method: 'POST', credentials: 'same-origin', headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ enabled })
        });
        const result = await response.json().catch(() => ({}));
        if (!response.ok) throw new Error(result.error || 'Could not update automatic survey drafts.');
        toast(enabled ? 'Automatic survey drafts enabled for new WhatsApp messages.' : 'Automatic survey drafts turned off.');
        await refreshWhatsAppInbox();
      } catch (error) {
        toast(error.message || 'Could not update automatic survey drafts.', true);
      } finally { finish(); if (toggleAutoDraft.isConnected) toggleAutoDraft.disabled = false; }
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
    if (useDraft) return openWhatsAppSurvey(useDraft.dataset.id);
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
  window.addEventListener('sunwise-agent-drafts-updated', refreshAgentDrafts);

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
    const toolbar = document.querySelector('.today-wa-batch-toolbar');
    if (toolbar) toolbar.hidden = count === 0;
    if (label) label.textContent = `${count} selected`;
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

  document.addEventListener('visibilitychange', () => {
    if (!document.hidden) refreshWhatsAppSetup();
  });
  setInterval(() => {
    if (document.querySelector('#whatsapp-setup')?.dataset.awaitingMessage === 'true') refreshWhatsAppSetup();
  }, 8000);

  setInterval(() => {
    if (document.visibilityState === 'visible') { refreshWhatsAppInbox(); refreshLeadOffers(); }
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
  openLinkedWhatsAppDraft();
})();
