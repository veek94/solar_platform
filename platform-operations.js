(() => {
  const byId = id => document.getElementById(id);
  const tabs = [...document.querySelectorAll('#operations-tabs [data-section]')];
  let section = 'metrics', page = 1, pages = 1, pending = null, deleteTarget = null;
  const labels = { direct: 'Direct / no referrer', search: 'Search', social: 'Social',
    whatsapp: 'WhatsApp', referral: 'Other referrals', unknown: 'Unknown' };
  const activityLabels = { login: 'Signed in', signup_completed: 'Registered', project_created: 'Project created',
    quote_sent: 'Quote opened by customer', quote_accepted: 'Quote accepted', invoice_issued: 'Invoice issued',
    payment_recorded: 'Payment recorded', whatsapp_share: 'WhatsApp share' };
  const date = value => value ? new Date(value).toLocaleString('en-NG', { dateStyle: 'medium', timeStyle: 'short' }) : 'Not recorded';
  const number = value => Number(value || 0).toLocaleString('en-NG');
  function element(tag, text, className) {
    const node = document.createElement(tag);
    if (text !== undefined) node.textContent = text;
    if (className) node.className = className;
    return node;
  }
  function stat(parent, label, value) {
    const card = element('article', undefined, 'operation-stat');
    card.append(element('span', label), element('strong', number(value)));
    parent.append(card);
  }
  function renderAccounts(data) {
    const counts = byId('account-counts'), list = byId('account-list');
    counts.replaceChildren(); list.replaceChildren();
    stat(counts, 'Total accounts', data.counts.total);
    stat(counts, 'Registered in selected dates', data.counts.registered);
    stat(counts, 'Free accounts', data.counts.free);
    stat(counts, 'Paid accounts', data.counts.paid);
    for (const account of data.accounts) {
      const card = element('details', undefined, 'account-card');
      const summary = element('summary');
      const heading = element('span', undefined, 'account-heading');
      heading.append(element('strong', account.name || 'Unnamed installer'),
        element('span', account.business || 'Business name not set', 'account-business'));
      summary.append(heading, element('span', account.plan, 'account-plan'));
      const details = element('dl', undefined, 'account-details');
      for (const [label, value] of [
        ['Email', account.email || 'Not provided'], ['Registered', date(account.createdAt)],
        ['Last recorded activity', account.lastActivityAt ? (activityLabels[account.lastActivity] || 'Activity') + ' · ' + date(account.lastActivityAt) : 'Not recorded'],
        ['Projects', number(account.projects)], ['Invoices', number(account.invoices)]
      ]) {
        const row = element('div'); row.append(element('dt', label), element('dd', value)); details.append(row);
      }
      card.append(summary, details);
      if (account.canDelete && account.id) {
        const actions = element('div', undefined, 'account-card-actions');
        const button = element('button', 'Delete account', 'delete-account-button');
        button.type = 'button';
        button.addEventListener('click', () => {
          deleteTarget = account;
          byId('delete-account-target').textContent = account.email;
          byId('delete-account-email').value = '';
          byId('delete-account-password').value = '';
          byId('delete-account-error').textContent = '';
          byId('delete-account-dialog').showModal();
        });
        actions.append(button); card.append(actions);
      }
      list.append(card);
    }
    if (!data.accounts.length) list.append(element('p', 'No accounts match these filters.', 'empty-state'));
    page = data.page; pages = data.pages;
    byId('account-page').textContent = 'Page ' + page + ' of ' + pages;
    byId('account-prev').disabled = page <= 1;
    byId('account-next').disabled = page >= pages;
    byId('account-status').textContent = number(data.matched) + ' matching accounts · Select a row for details.';
  }
  function renderTraffic(data) {
    const counts = byId('traffic-counts'), chart = byId('traffic-chart'), sources = byId('traffic-sources');
    counts.replaceChildren(); chart.replaceChildren(); sources.replaceChildren();
    stat(counts, 'Landing-page views', data.counts.views);
    stat(counts, 'Start free clicks', data.counts.startClicks);
    stat(counts, 'WhatsApp clicks', data.counts.whatsappClicks);
    stat(counts, 'Pricing views', data.counts.pricingViews);
    const max = Math.max(1, ...data.buckets.map(bucket => bucket.views));
    const buttons = [];
    function select(index) {
      buttons.forEach((button, i) => button.setAttribute('aria-pressed', String(index === i)));
      const bucket = data.buckets[index];
      const end = new Date(Date.parse(bucket.toExclusive + 'T00:00:00Z') - 86400000).toISOString().slice(0, 10);
      byId('traffic-selection').textContent = bucket.from + (end !== bucket.from ? ' – ' + end : '') + ' · ' + number(bucket.views) + ' views';
    }
    data.buckets.forEach((bucket, index) => {
      const button = element('button', undefined, 'trend-bar'); button.type = 'button';
      button.setAttribute('aria-label', bucket.from + ': ' + number(bucket.views) + ' views');
      const fill = element('span', undefined, 'trend-fill');
      fill.style.height = Math.max(3, bucket.views / max * 100) + '%';
      button.append(fill); button.addEventListener('click', () => select(index)); buttons.push(button); chart.append(button);
    });
    if (buttons.length) select(buttons.length - 1);
    for (const [source, count] of Object.entries(data.sources)) {
      const row = element('div', undefined, 'source-row');
      row.append(element('span', labels[source] || 'Unknown'), element('strong', number(count)));
      sources.append(row);
    }
  }
  async function load() {
    if (section === 'metrics') return;
    const selected = section;
    const from = byId('from-date').value, through = byId('through-date').value;
    const status = byId(selected === 'accounts' ? 'account-status' : 'traffic-status');
    if (!from || !through || from > through || !Number.isFinite(Date.parse(through))) {
      status.textContent = 'Choose a valid date range.'; return;
    }
    if (pending) pending.abort();
    pending = new AbortController();
    const request = pending;
    status.textContent = 'Loading ' + selected + '…';
    const body = { view: selected, from, to: new Date(Date.parse(through) + 86400000).toISOString().slice(0, 10) };
    if (selected === 'accounts') Object.assign(body, { query: byId('account-search').value,
      plan: byId('account-plan').value, recentOnly: byId('account-recent').checked, page });
    try {
      const response = await fetch('/api/admin/operations', { method: 'POST', credentials: 'same-origin',
        headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body), signal: request.signal });
      const data = await response.json();
      if (!response.ok) throw new Error(data.error || 'Could not load this view.');
      if (request.signal.aborted || selected !== section) return;
      if (selected === 'accounts') renderAccounts(data);
      else { renderTraffic(data); status.textContent = 'Showing ' + from + ' through ' + through; }
    } catch (error) {
      if (!request.signal.aborted && selected === section) {
        status.textContent = error.message || 'Could not load this view.';
        for (const id of selected === 'accounts' ? ['account-counts', 'account-list'] : ['traffic-counts', 'traffic-chart', 'traffic-sources', 'traffic-selection'])
          byId(id).replaceChildren();
      }
    }
  }
  function switchSection(next) {
    if (pending) pending.abort();
    section = next;
    tabs.forEach(tab => tab.setAttribute('aria-pressed', String(tab.dataset.section === next)));
    for (const name of ['metrics', 'accounts', 'traffic']) byId(name + '-panel').hidden = name !== next;
    if (next !== 'metrics') load();
  }
  tabs.forEach(tab => tab.addEventListener('click', () => switchSection(tab.dataset.section)));
  byId('delete-account-cancel').addEventListener('click', () => byId('delete-account-dialog').close());
  byId('delete-account-dialog').addEventListener('close', () => {
    deleteTarget = null;
    byId('delete-account-password').value = '';
    byId('delete-account-email').value = '';
  });
  byId('delete-account-form').addEventListener('submit', async event => {
    event.preventDefault();
    if (!deleteTarget) return;
    const target = deleteTarget, error = byId('delete-account-error'), submit = byId('delete-account-submit');
    const confirmationEmail = byId('delete-account-email').value.trim();
    if (confirmationEmail.toLowerCase() !== String(target.email || '').toLowerCase()) {
      error.textContent = 'The email does not match this account.'; return;
    }
    submit.disabled = true; error.textContent = 'Deleting account…';
    try {
      const response = await fetch('/api/admin/accounts/' + encodeURIComponent(target.id) + '/delete', {
        method: 'POST', credentials: 'same-origin', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ confirmationEmail, adminPassword: byId('delete-account-password').value })
      });
      const result = await response.json();
      if (!response.ok) throw new Error(result.error || 'Could not delete this account.');
      byId('delete-account-dialog').close();
      page = 1;
      await load();
      byId('account-status').textContent += result.mediaCleanupPending ? ' · Account deleted. Uploaded file cleanup needs attention.' : ' · Account deleted.';
    } catch (failure) { error.textContent = failure.message || 'Could not delete this account.'; }
    finally { submit.disabled = false; }
  });
  byId('account-filters').addEventListener('submit', event => { event.preventDefault(); page = 1; load(); });
  byId('account-plan').addEventListener('change', () => { page = 1; load(); });
  byId('account-recent').addEventListener('change', () => { page = 1; load(); });
  byId('account-prev').addEventListener('click', () => { if (page > 1) { page--; load(); } });
  byId('account-next').addEventListener('click', () => { if (page < pages) { page++; load(); } });
  window.addEventListener('sunwise:metrics-window', () => { page = 1; load(); });
})();
