(() => {
  'use strict';

  let linkedDraftInFlight = false;

  function activeReviewLink() {
    return location.pathname.startsWith('/workspace')
      ? location.hash.match(/^#survey-draft=([a-f0-9-]{36})$/)?.[1]
      : null;
  }

  async function copilotRequest(path, body) {
    const response = await fetch('/api/copilot/' + path, {
      credentials: 'same-origin',
      cache: 'no-store',
      ...(body && { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) })
    });
    const result = await response.json();
    if (!response.ok) throw new Error(result.error || 'Could not open this survey draft.');
    return result;
  }

  async function loadSavedDrafts(panel) {
    const result = await copilotRequest('survey-drafts');
    if (!panel.isConnected || !result.drafts.length) return;
    const list = panel.querySelector('ul');
    for (const draft of result.drafts) {
      const item = document.createElement('li');
      const link = document.createElement('a');
      link.href = draft.reviewPath;
      link.textContent = draft.name + ' · ' + draft.city;
      item.append(link);
      list.append(item);
    }
    panel.hidden = false;
  }

  async function loadWhatsAppSettings(panel) {
    const status = await copilotRequest('whatsapp');
    if (!panel.isConnected || !status.configured) return;
    renderWhatsAppSettings(panel, status);
  }

  function renderWhatsAppSettings(panel, status) {
    const message = panel.querySelector('[data-whatsapp-status]');
    const toggle = panel.querySelector('[data-action="toggle-whatsapp-surveys"]');
    const chat = panel.querySelector('[data-whatsapp-chat]');
    panel.hidden = false;
    message.textContent = status.enabled
      ? 'Send surveys from your verified business phone. Send STOP to disconnect.'
      : status.phoneVerified
        ? 'Enable replies to surveys from your verified business phone. Sunwise sends survey text to its AI provider to extract the details.'
        : 'Verify your business phone in Account settings to connect WhatsApp.';
    toggle.hidden = !status.enabled && (!status.phoneVerified || !status.consentAccepted);
    toggle.dataset.enabled = String(status.enabled);
    toggle.textContent = status.enabled ? 'Disconnect WhatsApp' : 'Connect WhatsApp';
    if (status.enabled && status.chatUrl) {
      chat.href = status.chatUrl;
      chat.hidden = false;
    } else {
      chat.removeAttribute('href');
      chat.hidden = true;
    }
  }

  function openIntake() {
    document.querySelector('#sunwise-copilot-overlay')?.remove();
    showModal('Prepare a survey draft', 'Paste the survey details you would send to Sunwise.', `
      <form id="agent-survey-intake">
        <label class="form-field">Survey message
          <textarea name="message" rows="6" maxlength="3000" required></textarea>
        </label>
        <p class="muted">Include a project label, city, state, site type, backup window and appliance details. Leave out customer names, phone numbers and addresses. Sunwise sends the message to the AI provider for extraction.</p>
        <p data-survey-result aria-live="polite"></p>
        <button class="button-primary" type="submit">Prepare draft</button>
      </form>
      <section data-saved-survey-drafts hidden><h3>Saved survey drafts</h3><ul></ul></section>
      <section class="notice" data-whatsapp-surveys hidden>
        <h3>WhatsApp surveys</h3>
        <p data-whatsapp-status aria-live="polite"></p>
        <button class="button-secondary" type="button" data-action="toggle-whatsapp-surveys"></button>
        <a class="button-secondary" data-whatsapp-chat target="_blank" rel="noopener noreferrer" hidden>Open WhatsApp</a>
      </section>`);
    document.querySelector('#agent-survey-intake textarea')?.focus();
    const drafts = document.querySelector('[data-saved-survey-drafts]');
    if (drafts) loadSavedDrafts(drafts).catch(error => toast(error.message, true));
    const panel = document.querySelector('[data-whatsapp-surveys]');
    if (panel) loadWhatsAppSettings(panel).catch(error => toast(error.message, true));
  }

  function prepareProjectForm(draft) {
    const { survey } = draft;
    closeModal();
    newProjectModal();
    const form = document.querySelector('#new-project-form');
    if (!form) throw new Error('Could not open the survey form.');
    const set = (name, value) => {
      if (form.elements.namedItem(name)) form.elements.namedItem(name).value = String(value);
    };
    const stateInput = form.elements.namedItem('state');
    const state = Array.from(stateInput?.options || []).find(option =>
      option.value.normalize('NFKD').replace(/[^A-Za-z0-9]/g, '').toUpperCase() === survey.state);
    set('state', state?.value || '');
    stateInput?.dispatchEvent(new Event('change', { bubbles: true }));
    for (const key of ['name', 'city', 'type', 'psh']) set(key, survey[key]);
    const sunHoursInput = form.elements.namedItem('psh');
    if (sunHoursInput) sunHoursInput.step = 'any';
    set('backupStart', survey.backupWindow.start);
    set('backupEnd', survey.backupWindow.end);
    for (const [period, share] of Object.entries(survey.loadProfile)) {
      set(`profile${period[0].toUpperCase()}${period.slice(1)}`, Math.round(share * 100));
    }
    for (const [key, value] of Object.entries(survey.designParams)) set(key, value);
    const list = form.querySelector('#appliances-host .appliance-list');
    if (!list) throw new Error('Could not open the appliance list.');
    list.innerHTML = survey.appliances.map((item, index) => applianceRow(item, index)).join('');
    form.insertAdjacentHTML('afterbegin', '<p class="notice">Review the extracted survey and add customer details before creating the project and quotation.</p>');
    updateSizing();
    form.elements.namedItem('customer')?.focus();
  }

  async function openLinkedDraft() {
    const id = activeReviewLink();
    if (!id || !activeInstaller || portalMode || linkedDraftInFlight) return;
    const installerId = activeInstaller.id;
    linkedDraftInFlight = true;
    try {
      const draft = await copilotRequest('survey-drafts/' + id);
      if (activeInstaller?.id !== installerId || activeReviewLink() !== id) return;
      prepareProjectForm(draft);
      history.replaceState(history.state, '', location.pathname + location.search);
    } catch (error) {
      if (activeInstaller?.id === installerId) toast(error.message, true);
    } finally {
      linkedDraftInFlight = false;
      if (activeReviewLink() && activeReviewLink() !== id) openLinkedDraft();
    }
  }

  document.addEventListener('click', async event => {
    const toggle = event.target.closest('[data-action="toggle-whatsapp-surveys"]');
    if (!toggle) return;
    const panel = toggle.closest('[data-whatsapp-surveys]');
    toggle.disabled = true;
    try {
      const status = await copilotRequest('whatsapp', { enabled: toggle.dataset.enabled !== 'true' });
      if (panel.isConnected) renderWhatsAppSettings(panel, status);
    } catch (error) {
      if (panel.isConnected) toast(error.message, true);
    } finally {
      toggle.disabled = false;
    }
  });

  document.addEventListener('submit', async event => {
    const form = event.target;
    if (form.id !== 'agent-survey-intake') return;
    event.preventDefault();
    const button = form.querySelector('button[type="submit"]');
    const status = form.querySelector('[data-survey-result]');
    button.disabled = true;
    status.textContent = 'Preparing the survey…';
    try {
      const result = await copilotRequest('survey-drafts', { message: new FormData(form).get('message') });
      if (!form.isConnected) return;
      status.textContent = result.reply;
      if (result.kind === 'draft') {
        const review = document.createElement('a');
        review.href = result.reviewPath;
        review.textContent = 'Review survey';
        review.className = 'button-secondary';
        status.append(document.createElement('br'), review);
      } else {
        form.elements.namedItem('message')?.focus();
      }
    } catch (error) {
      status.textContent = error.message;
    } finally {
      button.disabled = false;
    }
  });

  window.addEventListener('hashchange', openLinkedDraft);
  window.SunwiseSurveyReview = { openIntake, openLinkedDraft };
})();
