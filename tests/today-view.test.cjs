const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const test = require('node:test');
const todayQueue = require('../shared/today-queue');

test('Today render adds accepted-quote and invoice actions with reviewable WhatsApp drafts', async () => {
  const appContent = { innerHTML: '' };
  const inboxSlot = { innerHTML: '' };
  const crumb = { textContent: '' };
  const badge = { textContent: '' };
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
    SunwiseTodayQueue: todayQueue,
    SunwiseEngineeringUtils: {
      normalizeNgPhone: phone => phone,
      whatsappLink: (phone, message) => `https://wa.me/${phone}?text=${encodeURIComponent(message)}`
    }
  };
  const context = {
    window,
    document: { querySelector: selector => ({ '#app-content': appContent, '#crumb-current': crumb, '#today-count': badge, '#today-whatsapp-inbox': inboxSlot, '.share-link-output': shareOutput })[selector] || null, addEventListener() {} },
    db,
    activeInvoices: () => db.invoices,
    activeInstaller: { id: 'installer-1' },
    currentView: 'today',
    currentShareProjectId: 'accepted-1',
    currentShareUrl: 'https://example.test/customer/opaque-token',
    detailTab: 'overview',
    portalMode: false,
    apiMode: true,
    fetch: async () => ({ ok: true, json: async () => ({
      receiveConfigured: true, replyConfigured: true, aiConfigured: true, aiConsentAccepted: true,
      messages: [
        { id: 'wamid.survey-message-one', message: 'Two freezers on backup', receivedAt: '2026-12-16T10:00:00.000Z', status: 'new', acknowledgementStatus: 'delivered', surveyDraft: null },
        { id: 'wamid.survey-message-failed', message: 'Please confirm receipt', receivedAt: '2026-12-16T10:02:00.000Z', status: 'new', acknowledgementStatus: 'failed', canRetryAcknowledgement: true, surveyDraft: null },
        { id: 'wamid.survey-message-two', message: 'Each freezer is 300 watts', receivedAt: '2026-12-16T10:01:00.000Z', status: 'new', surveyDraft: null }
      ]
    }) }),
    pageHead: () => '<header>Today</header>',
    esc: value => String(value).replace(/[&<>"']/g, character => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[character]),
    money: amount => `₦${Number(amount).toLocaleString('en-NG')}`,
    setInterval() {}
  };

  vm.runInNewContext(fs.readFileSync(path.join(__dirname, '..', 'workspace-today.js'), 'utf8'), context);
  handlers.render();
  assert.match(appContent.innerHTML, /Create invoice for accepted quote/);
  assert.match(appContent.innerHTML, /data-action="create-invoice-from-accepted" data-id="accepted-1"/);
  assert.match(appContent.innerHTML, /Draft WhatsApp reminder/);
  assert.match(appContent.innerHTML, /WhatsApp messages/);
  assert.match(appContent.innerHTML, /id="today-whatsapp-inbox"/);
  assert.match(appContent.innerHTML, /They never create or edit a quote automatically/);
  assert.match(appContent.innerHTML, /https:\/\/wa\.me\/08035550183\?text=/);
  assert.equal(crumb.textContent, 'Today');
  assert.equal(badge.textContent, '2');
  await new Promise(resolve => setImmediate(resolve));
  assert.match(inboxSlot.innerHTML, /Sunwise reply delivered/);
  assert.match(inboxSlot.innerHTML, /Retry reply once/);
  assert.match(inboxSlot.innerHTML, /data-action="retry-whatsapp-acknowledgement" data-id="wamid\.survey-message-failed"/);
  assert.match(inboxSlot.innerHTML, /Build a survey from several messages/);
  assert.match(inboxSlot.innerHTML, /data-wa-select-id="wamid\.survey-message-one"/);
  assert.match(inboxSlot.innerHTML, /data-wa-select-id="wamid\.survey-message-two"/);
  assert.match(inboxSlot.innerHTML, /Prepare selected messages as one survey/);

  handlers.renderProjectModal(db.projects[0]);
  assert.match(shareOutput.html, /Share via WhatsApp/);
  assert.match(shareOutput.html, /review and send/);
});
