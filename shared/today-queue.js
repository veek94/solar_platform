(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  if (root) root.SunwiseTodayQueue = api;
})(typeof globalThis === 'object' ? globalThis : this, function () {
  'use strict';

  function lagosDate(now = new Date()) {
    const parts = new Intl.DateTimeFormat('en-CA', {
      timeZone: 'Africa/Lagos', year: 'numeric', month: '2-digit', day: '2-digit'
    }).formatToParts(now);
    const values = Object.fromEntries(parts.map(part => [part.type, part.value]));
    return `${values.year}-${values.month}-${values.day}`;
  }

  function dayNumber(value) {
    if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return null;
    const timestamp = Date.parse(`${value}T00:00:00.000Z`);
    if (!Number.isFinite(timestamp) || new Date(timestamp).toISOString().slice(0, 10) !== value) return null;
    return Math.floor(timestamp / 86400000);
  }

  function buildTodayQueue({ projects = [], invoices = [], today = lagosDate() } = {}) {
    const projectRows = Array.isArray(projects) ? projects.filter(item => item && typeof item === 'object') : [];
    const invoiceRows = Array.isArray(invoices) ? invoices.filter(item => item && typeof item === 'object') : [];
    const activeInvoices = invoiceRows.filter(invoice => !invoice.replacedBy && !['Revised', 'Void', 'Cancelled', 'Canceled'].includes(String(invoice.status || '')));
    const projectById = new Map(projectRows.map(project => [String(project.id), project]));
    const projectsWithOpenInvoice = new Set(activeInvoices.map(invoice => String(invoice.projectId)));
    const todayNumber = dayNumber(today);
    const tasks = [];

    for (const project of projectRows) {
      const projectId = String(project.id || '');
      if (!projectId) continue;
      const hasOpenInvoice = projectsWithOpenInvoice.has(projectId);
      const hasPendingChange = String(project.customerRequest?.status || '').toLowerCase() === 'pending review';
      if (hasPendingChange) {
        tasks.push({ id: `change:${projectId}`, kind: 'customer-change', priority: 0, projectId, title: 'Review customer change request', detail: project.customerRequest.message || 'A customer is waiting for your review.' });
      }
      if (project.status === 'Customer accepted' && !hasOpenInvoice) {
        tasks.push({ id: `invoice-create:${projectId}`, kind: 'invoice-create', priority: 1, projectId, title: 'Create invoice for accepted quote', detail: `${project.customer || 'Customer'} · ${project.name || 'Project'} · Quote accepted` });
      }
      const lastMessage = Array.isArray(project.customerMessages) ? project.customerMessages[project.customerMessages.length - 1] : null;
      const messageText = String(lastMessage?.message || '').toLowerCase();
      const isAcceptanceEvent = messageText.includes('accepted the quotation') || messageText.startsWith('accepted revised invoice ');
      const alreadyActionable = hasPendingChange || isAcceptanceEvent;
      if (!alreadyActionable && String(lastMessage?.from || '').toLowerCase() === 'customer') {
        if (!messageText.startsWith('submitted a bank transfer notice for ')) {
          tasks.push({ id: `reply:${projectId}`, kind: 'customer-reply', priority: 0, projectId, title: 'Reply to customer', detail: lastMessage.message || 'A customer message needs a reply.' });
        }
      }
      if (!hasOpenInvoice && ['Quote ready', 'Awaiting acceptance'].includes(project.status)) {
        tasks.push({ id: `quote:${projectId}`, kind: 'quote-follow-up', priority: 3, projectId, title: 'Follow up on quotation', detail: `${project.customer || 'Customer'} · ${project.name || 'Project'} · ${project.status}` });
      }
    }

    for (const invoice of activeInvoices) {
      const project = projectById.get(String(invoice.projectId));
      for (const notice of Array.isArray(invoice.paymentNotices) ? invoice.paymentNotices : []) {
        if (notice?.status !== 'Needs installer verification' || !Number.isSafeInteger(Number(notice.amount)) || Number(notice.amount) <= 0 || typeof notice.reference !== 'string' || !notice.reference.trim()) continue;
        tasks.push({
          id: `notice:${invoice.id}:${String(notice.reference || '')}`,
          kind: 'payment-notice',
          priority: 0,
          projectId: String(invoice.projectId || ''),
          invoiceId: String(invoice.id || ''),
          amount: Number(notice.amount) || 0,
          reference: String(notice.reference || ''),
          customer: invoice.customer || project?.customer || 'Customer',
          title: 'Verify customer transfer notice',
          detail: `${invoice.customer || project?.customer || 'Customer'} · ${invoice.id || 'Invoice'} · ${notice.reference || 'Reference not provided'}`
        });
      }
      const total = Number(invoice.amount), paid = Number(invoice.paid) || 0;
      const balance = total - paid;
      if (!Number.isSafeInteger(total) || total <= 0 || !Number.isSafeInteger(paid) || paid < 0 || paid > total || balance <= 0) continue;
      const dueNumber = dayNumber(invoice.due);
      if (todayNumber === null || dueNumber === null) continue;
      const daysUntilDue = dueNumber - todayNumber;
      if (daysUntilDue > 3) continue;
      const overdue = daysUntilDue < 0;
      tasks.push({
        id: `invoice:${invoice.id}`,
        kind: overdue ? 'invoice-overdue' : daysUntilDue === 0 ? 'invoice-due' : 'invoice-upcoming',
        priority: overdue || daysUntilDue === 0 ? 1 : 2,
        projectId: String(invoice.projectId || ''),
        invoiceId: String(invoice.id || ''),
        dueDate: invoice.due,
        daysUntilDue,
        balance,
        phone: project?.phone || '',
        customer: invoice.customer || project?.customer || 'Customer',
        title: overdue ? 'Overdue invoice' : daysUntilDue === 0 ? 'Invoice due today' : 'Invoice due soon',
        detail: `${invoice.customer || project?.customer || 'Customer'} · ${invoice.id || 'Invoice'} · ${balance} outstanding`
      });
    }

    return tasks.sort((left, right) => left.priority - right.priority
      || (left.daysUntilDue ?? Number.POSITIVE_INFINITY) - (right.daysUntilDue ?? Number.POSITIVE_INFINITY)
      || left.title.localeCompare(right.title));
  }

  return { lagosDate, dayNumber, buildTodayQueue };
});
