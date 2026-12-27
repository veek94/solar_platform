const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const test = require('node:test');
const todayQueue = require('../shared/today-queue');

test('Today render adds accepted-quote and invoice actions with reviewable WhatsApp drafts', async () => {
  const appContent = { innerHTML: '' };
  const inboxSlot = { innerHTML: '', querySelector: () => null, querySelectorAll: () => [] };
  const crumb = { textContent: '' };
  const badge = { textContent: '', setAttribute() {} };
  let linkedDraftScrolled = false;
  let replacedHistoryUrl = '';
  let viewChanges = 0;
  const clickHandlers = [];
  let projectForm = null;
  let newProjectCalls = 0;
  let commandActionOpened = null;
  const toastMessages = [];
  const linkedDraftCard = { scrollIntoView() { linkedDraftScrolled = true; }, classList: { add(name) { this.lastAdded = name; } } };
  const shareOutput = { html: '', querySelector: () => null, insertAdjacentHTML(_where, html) { this.html += html; } };
  const db = {
    projects: [
      { id: 'accepted-1', name: 'Accepted install', customer: 'Ada', phone: '08035550182', status: 'Customer accepted' },
      { id: 'invoice-1', name: 'Due invoice', customer: 'Bola', phone: '08035550183', status: 'In progress' }
    ],
    invoices: [{ id: 'INV-1', projectId: 'invoice-1', customer: 'Bola', amount: 25000, paid: 5000, due: '2026-12-10', status: 'Part paid' }]
  };
  const handlers = {
    render: () => 'rendered',
    renderProjectModal: () => 'project rendered',
    extend(name, wrapper) { this[name] = wrapper(this[name]); }
  };
  const window = {
    SunwiseAppHandlers: handlers,
    addEventListener() {},
    SunwiseTodayQueue: todayQueue,
    runSunwiseWhatsAppCommandAction: (messageId, action) => { commandActionOpened = { messageId, action }; },
    SunwiseEngineeringUtils: {
      normalizeNgPhone: phone => phone,
      whatsappLink: (phone, message) => `https://wa.me/${phone}?text=${encodeURIComponent(message)}`
    }
  };
  const context = {
    window,
    document: {
      querySelector: selector => selector === '#new-project-form' ? projectForm : ({ '#app-content': appContent, '#crumb-current': crumb, '#today-count': badge, '#today-whatsapp-inbox': inboxSlot, '.share-link-output': shareOutput })[selector] || null,
      getElementById: id => id === 'whatsapp-message-wamid.survey-message-auto==' ? linkedDraftCard : null,
      addEventListener(type, handler) { if (type === 'click') clickHandlers.push(handler); },
      createElement: () => ({ className: '', innerHTML: '', textContent: '' })
    },
    location: { hash: '#whatsapp-draft=wamid.survey-message-auto%3D%3D', pathname: '/workspace', search: '' },
    history: { state: null, replaceState(_state, _title, url) { replacedHistoryUrl = url; context.location.hash = ''; } },
    setTimeout, clearTimeout,
    db,
    activeInvoices: () => db.invoices,
    activeInstaller: { id: 'installer-1' },
    currentView: 'projects',
    setView(view) { context.currentView = view; viewChanges++; },
    currentShareProjectId: 'accepted-1',
    currentShareUrl: 'https://example.test/customer/opaque-token',
    newProjectModal() {
      newProjectCalls++;
      const applianceList = { innerHTML: '' }, preview = { innerHTML: '' };
      projectForm = {
        id: 'new-project-form', dataset: {},
        elements: {
          customer: { value: '' }, phone: { value: '' }, name: { value: '' }, address: { value: '' }, city: { value: '' },
          state: { value: '', options: [{ value: 'Lagos' }] }, backupStart: { value: '0' }, backupEnd: { value: '24' }
        },
        querySelector: selector => selector === '.appliance-list' ? applianceList : selector === '#sizing-preview' ? preview : null,
        prepend(notice) { this.notice = notice; }
      };
    },
    requestAnimationFrame(callback) { callback(); },
    applianceRow: () => '<div class="appliance-item"></div>',
    toast(message) { toastMessages.push(message); },
    detailTab: 'overview',
    portalMode: false,
    apiMode: true,
    fetch: async () => ({ ok: true, json: async () => ({
      receiveConfigured: true, replyConfigured: true, aiConfigured: true, aiConsentAccepted: true,
      autoDraftAvailable: true, autoDraftEnabled: true,
      messages: [
        { id: 'wamid.survey-message-one', message: 'Two freezers on backup', receivedAt: '2026-12-16T10:00:00.000Z', status: 'new', acknowledgementStatus: 'delivered', surveyDraft: null, commandDraft: { answer: 'I can open your project for review.', action: { type: 'open_project', projectId: 'accepted-1', view: null, label: 'Open Accepted install', channel: 'whatsapp' }, createdAt: '2026-12-16T10:00:01.000Z', expiresAt: '2026-12-16T10:15:01.000Z', replyStatus: 'delivered' } },
        { id: 'wamid.survey-message-failed', message: 'Please confirm receipt', receivedAt: '2026-12-16T10:02:00.000Z', status: 'new', acknowledgementStatus: 'failed', canRetryAcknowledgement: true, surveyDraft: null },
        { id: 'wamid.survey-message-two', message: 'Each freezer is 300 watts', receivedAt: '2026-12-16T10:01:00.000Z', status: 'new', surveyDraft: null },
        { id: 'wamid.survey-message-auto-prior', quoteConversationId: 'conversation-a', message: 'Earlier survey state', receivedAt: '2026-12-16T09:59:00.000Z', status: 'new' },
        { id: 'wamid.survey-message-auto==', quoteConversationId: 'conversation-a', message: 'One freezer for the shop', receivedAt: '2026-12-16T10:03:00.000Z', status: 'new', autoSurveyDraft: { status: 'complete', replyStatus: 'delivered' }, surveyDraft: { draft: { customerName: null, customerPhone: null, projectName: null, address: null, city: null, state: null, backupWindow: { start: 18, end: 6 }, appliances: [] }, missing: ['Freezer wattage'], sourceMessageCount: 1 } },
        { id: 'wamid.survey-message-window-unknown', message: 'One freezer; backup needed', receivedAt: '2026-12-16T10:04:00.000Z', status: 'new', surveyDraft: { draft: { customerName: null, customerPhone: null, projectName: null, address: null, city: null, state: null, backupWindow: { start: null, end: null }, appliances: [] }, missing: ['backup window start and end'], sourceMessageCount: 1 } }
      ]
    }) }),
    pageHead: () => '<header>Today</header>',
    esc: value => String(value).replace(/[&<>"']/g, character => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[character]),
    money: amount => `₦${Number(amount).toLocaleString('en-NG')}`,
    setInterval() {}
  };

  vm.runInNewContext(fs.readFileSync(path.join(__dirname, '..', 'workspace-today.js'), 'utf8'), context);
  handlers.render();
  assert.equal(viewChanges, 1, 'a review link opens the Today inbox when the workspace first loads');
  assert.match(appContent.innerHTML, /Create invoice for accepted quote/);
  assert.match(appContent.innerHTML, /data-action="create-invoice-from-accepted" data-id="accepted-1"/);
  assert.match(appContent.innerHTML, /Draft WhatsApp reminder/);
  assert.match(appContent.innerHTML, /Sunwise drafts/);
  assert.match(appContent.innerHTML, /id="today-agent-drafts"/);
  assert.match(appContent.innerHTML, /WhatsApp messages/);
  assert.match(appContent.innerHTML, /id="today-whatsapp-inbox"/);
  assert.ok(appContent.innerHTML.indexOf('Actions ·') < appContent.innerHTML.indexOf('WhatsApp messages'));
  assert.ok(appContent.innerHTML.indexOf('WhatsApp messages') < appContent.innerHTML.indexOf('Sunwise drafts'));
  assert.match(appContent.innerHTML, /https:\/\/wa\.me\/08035550183\?text=/);
  assert.equal(crumb.textContent, 'Today');
  assert.equal(badge.textContent, '2');
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(linkedDraftScrolled, false, 'a survey link opens the form directly');
  assert.equal(newProjectCalls, 1);
  assert.equal(projectForm.elements.backupStart.value, '18');
  assert.equal(replacedHistoryUrl, '/workspace', 'the one-time review hash is removed after opening the form');
  assert.match(inboxSlot.innerHTML, /Turn off automatic drafts/);
  assert.match(inboxSlot.innerHTML, /Draft ready; WhatsApp delivered the review link/);
  assert.match(inboxSlot.innerHTML, /Sunwise reply delivered/);
  assert.match(inboxSlot.innerHTML, /Retry reply once/);
  assert.match(inboxSlot.innerHTML, /data-action="retry-whatsapp-acknowledgement" data-id="wamid\.survey-message-failed"/);
  assert.match(inboxSlot.innerHTML, /Selected messages/);
  assert.match(inboxSlot.innerHTML, /data-wa-select-id="wamid\.survey-message-one"/);
  assert.match(inboxSlot.innerHTML, /data-wa-select-id="wamid\.survey-message-two"/);
  assert.match(inboxSlot.innerHTML, /Prepare survey/);
  assert.match(inboxSlot.innerHTML, /data-chat-thread="quote:conversation-a"/);
  assert.match(inboxSlot.innerHTML, /data-wa-filter="open"/);
  assert.match(inboxSlot.innerHTML, /class="today-inbox-settings"/);
  assert.match(inboxSlot.innerHTML, /1 earlier message/);
  assert.match(inboxSlot.innerHTML, /Earlier survey state/);
  assert.ok(inboxSlot.innerHTML.indexOf('id="whatsapp-message-wamid.survey-message-auto-prior"') <
    inboxSlot.innerHTML.indexOf('id="whatsapp-message-wamid.survey-message-auto=="'));
  assert.match(inboxSlot.innerHTML, /Backup window stated: 18:00–06:00/);
  assert.match(inboxSlot.innerHTML, /Backup window not stated/);
  assert.match(inboxSlot.innerHTML, /AI survey drafts and command suggestions/);
  assert.match(inboxSlot.innerHTML, /Review and approve quotes before receiving a PDF/);
  assert.match(inboxSlot.innerHTML, /Sunwise response · review required/);
  assert.match(inboxSlot.innerHTML, /Ask Sunwise about this message/);

  const commandButton = { dataset: { id: 'wamid.survey-message-one' } };
  for (const handler of clickHandlers) await handler({ target: { closest: selector => selector === '[data-action="run-whatsapp-command-action"]' ? commandButton : null } });
  assert.equal(commandActionOpened.messageId, 'wamid.survey-message-one');
  assert.equal(commandActionOpened.action.type, 'open_project');

  const draftButton = { dataset: { id: 'wamid.survey-message-auto==' } };
  assert.ok(window.__sunwiseWhatsAppSurveyDrafts?.[draftButton.dataset.id]);
  for (const handler of clickHandlers) await handler({ target: { closest: selector => selector === '[data-action="use-whatsapp-survey-draft"]' ? draftButton : null } });
  assert.deepEqual(toastMessages, []);
  assert.equal(newProjectCalls, 2);
  assert.equal(projectForm.elements.backupStart.value, '18');
  assert.equal(projectForm.elements.backupEnd.value, '6');
  assert.equal(projectForm.dataset.backupWindowCustomized, 'true');
  assert.match(projectForm.notice.innerHTML, /Confirm the extracted backup start and end times/);

  handlers.renderProjectModal(db.projects[0]);
  assert.match(shareOutput.html, /Share via WhatsApp/);
  assert.match(shareOutput.html, /review and send/);

  context.activeInstaller = null;
  context.apiMode = false;
  handlers.render();
  assert.match(appContent.innerHTML, /Create invoice for accepted quote/);
  assert.doesNotMatch(appContent.innerHTML, /today-whatsapp-inbox|today-agent-drafts|today-lead-offers/);
});
