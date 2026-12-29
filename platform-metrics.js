(() => {
  const byId = id => document.getElementById(id);
  const fromInput = byId('from-date'), throughInput = byId('through-date');
  const refresh = byId('refresh-metrics'), status = byId('metrics-status'), grid = byId('metrics-grid');
  const dialog = byId('metric-detail'), chart = byId('trend-chart');
  const presets = [...document.querySelectorAll('[data-days]')];
  const explanations = {
    activation_7d: 'The share of eligible new installers who sent a first quote within seven days of registering. Accounts less than seven days old are excluded.',
    quotes_per_active_installer: 'The number of distinct sent quote revisions divided by installers who sent a quote in the selected period.',
    quote_to_accepted: 'The share of quote revisions sent in this period that were accepted. A quote counts as sent when the customer first opens its priced link.',
    share_via_sunwise: 'The share of recorded payment value attributed to a Sunwise payment link or virtual account. Other recorded payment methods are included only in the total.',
    median_days_to_paid: 'The middle time from invoice issue to full payment among eligible invoices issued in the selected period.',
    paid_conversion: 'The share of installers who sent a quote in the last 30 days and currently have a paid plan. This is a current snapshot and does not change with the date filter.',
    retention_90d: 'The share of eligible signup accounts that sent a quote between 60 and 90 days after registration. Only accounts at least 90 days old are eligible.',
    ai_cost_per_active_installer_month: 'Recorded AI provider cost divided by the number of distinct active installer-months. This measures cost, not the amount charged to installers.'
  };
  const goals = {
    activation_7d: 'Suggested goal: 60%',
    quotes_per_active_installer: 'Suggested monthly goal: 3 quotes',
    quote_to_accepted: 'No goal set yet',
    share_via_sunwise: 'Future goal: 30%',
    median_days_to_paid: 'No goal set yet',
    paid_conversion: 'Suggested goal: 30%',
    retention_90d: 'Suggested goal: 70%',
    ai_cost_per_active_installer_month: 'Recorded provider cost'
  };
  const isoDate = date => date.toISOString().slice(0, 10);
  const today = new Date();
  const todayUtc = new Date(Date.UTC(today.getFullYear(), today.getMonth(), today.getDate()));
  const addDays = (date, days) => new Date(date.getTime() + days * 86400000);
  const money = kobo => new Intl.NumberFormat('en-NG', { style: 'currency', currency: 'NGN', maximumFractionDigits: 0 }).format(kobo / 100);
  const number = value => Number(value).toLocaleString('en-NG', { maximumFractionDigits: 1 });
  let windowParams = null, detailRequest = null;

  function formatValue(metric, value = metric.value) {
    if (value === null || value === undefined || !Number.isFinite(Number(value))) return 'Not available yet';
    if (metric.kind === 'ratio') return (Number(value) * 100).toFixed(1) + '%';
    if (metric.kind === 'days') return Number(value).toFixed(1) + ' days';
    if (metric.kind === 'currency_kobo') return money(Number(value));
    return number(value);
  }
  function countLabel(metric) {
    if (metric.key === 'quotes_per_active_installer') return number(metric.numerator) + ' quotes from ' + number(metric.denominator) + ' active installers';
    if (metric.key === 'median_days_to_paid') return number(metric.numerator) + ' fully paid invoices in sample';
    const units = {
      activation_7d: 'new installers activated',
      quote_to_accepted: 'quotes accepted',
      paid_conversion: 'active installers on paid plans',
      retention_90d: 'installers retained'
    };
    if (units[metric.key] && Number.isFinite(metric.numerator) && Number.isFinite(metric.denominator))
      return number(metric.numerator) + ' of ' + number(metric.denominator) + ' · ' + units[metric.key];
    if (Number.isFinite(metric.numerator) && Number.isFinite(metric.denominator))
      return number(metric.numerator) + ' of ' + number(metric.denominator);
    if (Number.isFinite(metric.numeratorKobo) && Number.isFinite(metric.denominatorKobo))
      return money(metric.numeratorKobo) + ' of ' + money(metric.denominatorKobo);
    if (Number.isSafeInteger(metric.totalKobo) && Number.isSafeInteger(metric.activeInstallerMonths))
      return money(metric.totalKobo) + ' across ' + number(metric.activeInstallerMonths) + ' active installer-months';
    return '';
  }
  function setPreset(days) {
    fromInput.value = isoDate(addDays(todayUtc, 1 - days));
    throughInput.value = isoDate(todayUtc);
    updatePresets();
  }
  function updatePresets() {
    presets.forEach(button => {
      const days = Number(button.dataset.days);
      button.setAttribute('aria-pressed', String(fromInput.value === isoDate(addDays(todayUtc, 1 - days)) && throughInput.value === isoDate(todayUtc)));
    });
  }
  function render(metrics) {
    grid.replaceChildren();
    if (!Array.isArray(metrics) || metrics.length !== 8) {
      const empty = document.createElement('p');
      empty.className = 'empty-state';
      empty.textContent = 'The metrics response is incomplete. Refresh or contact the platform operator.';
      grid.append(empty);
      return;
    }
    for (const metric of metrics) {
      const button = document.createElement('button');
      button.type = 'button';
      button.className = 'metric-card';
      const title = document.createElement('span');
      title.className = 'metric-title';
      title.textContent = metric.label;
      const value = document.createElement('strong');
      value.className = 'metric-value';
      value.textContent = formatValue(metric);
      const count = document.createElement('span');
      count.className = 'metric-count';
      count.textContent = countLabel(metric);
      const target = document.createElement('span');
      target.className = 'metric-target';
      target.textContent = goals[metric.key] || 'No goal set';
      const hint = document.createElement('span');
      hint.className = 'metric-explore';
      hint.textContent = 'Explore metric →';
      button.append(title, value, count, target, hint);
      button.addEventListener('click', () => openDetail(metric));
      grid.append(button);
    }
  }
  function pointLabel(point) {
    const last = new Date(Date.parse(point.toExclusive + 'T00:00:00Z') - 86400000).toISOString().slice(0, 10);
    return point.from === last ? point.from : point.from + ' – ' + last;
  }
  function renderTrend(metric, points) {
    chart.replaceChildren();
    const selection = byId('trend-selection');
    selection.textContent = '';
    if (!points.length) {
      byId('trend-status').textContent = metric.key === 'paid_conversion'
        ? 'Historical plan changes are unavailable, so a trend is not shown.' : 'No trend data available.';
      return;
    }
    byId('trend-status').textContent = 'Select a bar to inspect that period. Gaps mean no eligible data.';
    const max = Math.max(...points.map(p => Number.isFinite(p.value) ? Math.max(p.value, 0) : 0), metric.kind === 'ratio' ? 1 : 0.01);
    const buttons = [];
    const select = index => {
      buttons.forEach((button, i) => button.setAttribute('aria-pressed', String(i === index)));
      const p = points[index];
      selection.textContent = pointLabel(p) + ' · ' + formatValue(metric, p.value)
        + (Number.isFinite(p.numerator) ? ' · ' + number(p.numerator) + ' of ' + number(p.denominator) : '');
    };
    points.forEach((point, index) => {
      const button = document.createElement('button');
      button.type = 'button';
      button.className = 'trend-bar';
      button.setAttribute('aria-label', pointLabel(point) + ': ' + formatValue(metric, point.value));
      const bar = document.createElement('span');
      bar.className = 'trend-fill';
      bar.style.height = point.value === null ? '3px' : Math.max(3, Math.max(0, point.value) / max * 100) + '%';
      if (point.value === null) bar.classList.add('no-data');
      button.append(bar);
      button.addEventListener('click', () => select(index));
      buttons.push(button);
      chart.append(button);
    });
    select(points.length - 1);
  }
  async function openDetail(metric) {
    if (!windowParams) return;
    if (detailRequest) detailRequest.abort();
    detailRequest = new AbortController();
    const request = detailRequest;
    byId('detail-title').textContent = metric.label;
    byId('detail-description').textContent = explanations[metric.key] || 'An aggregate platform metric.';
    const summary = byId('detail-summary');
    summary.replaceChildren();
    for (const text of [formatValue(metric), countLabel(metric), goals[metric.key]].filter(Boolean)) {
      const line = document.createElement('p');
      line.textContent = text;
      summary.append(line);
    }
    chart.replaceChildren();
    byId('trend-selection').textContent = '';
    byId('trend-status').textContent = 'Loading trend…';
    dialog.showModal();
    try {
      const params = new URLSearchParams(windowParams);
      params.set('metric', metric.key);
      const response = await fetch('/api/admin/metrics?' + params, { credentials: 'same-origin', signal: request.signal });
      if (!response.ok) throw new Error('Trend unavailable. Close and try again.');
      const data = await response.json();
      if (!request.signal.aborted) renderTrend(metric, Array.isArray(data.trend) ? data.trend : []);
    } catch (error) {
      if (!request.signal.aborted) byId('trend-status').textContent = error.message || 'Trend unavailable.';
    }
  }
  byId('close-detail').addEventListener('click', () => dialog.close());
  dialog.addEventListener('close', () => { if (detailRequest) detailRequest.abort(); });

  async function loadMetrics() {
    if (!fromInput.value || !throughInput.value || fromInput.value > throughInput.value || throughInput.value > isoDate(todayUtc)) {
      SunwiseFeedback.setStatus(status, 'Choose a valid date range ending today or earlier.', 'failure');
      status.classList.add('error');
      return;
    }
    const endExclusive = addDays(new Date(throughInput.value + 'T00:00:00Z'), 1);
    const params = new URLSearchParams({ from: fromInput.value, to: isoDate(endExclusive) });
    refresh.disabled = true;
    presets.forEach(button => { button.disabled = true; });
    status.classList.remove('error');
    const finish = SunwiseFeedback.beginButton(refresh);
    SunwiseFeedback.setStatus(status, 'Loading aggregate metrics…', 'progress');
    try {
      const response = await fetch('/api/admin/metrics?' + params, { credentials: 'same-origin', headers: { Accept: 'application/json' } });
      const data = await response.json();
      if (!response.ok) {
        if (response.status === 401) throw new Error('Sign in to the platform metrics account, then reload this page.');
        if (response.status === 403) throw new Error('Platform metrics access is not enabled for this account.');
        throw new Error(data.error || 'Metrics could not be loaded.');
      }
      windowParams = params.toString();
      render(data.metrics);
      if (typeof window !== 'undefined') window.dispatchEvent(new Event('sunwise:metrics-window'));
      SunwiseFeedback.setStatus(status, 'Showing ' + data.window.from + ' through ' + throughInput.value + ' · ' + data.window.days + ' days', 'success');
    } catch (error) {
      windowParams = null;
      grid.replaceChildren();
      const message = document.createElement('p');
      message.className = 'empty-state';
      message.textContent = error.message;
      grid.append(message);
      SunwiseFeedback.setStatus(status, 'Metrics unavailable', 'failure');
      status.classList.add('error');
    } finally {
      finish();
      refresh.disabled = false;
      presets.forEach(button => { button.disabled = false; });
    }
  }
  presets.forEach(button => button.addEventListener('click', () => { setPreset(Number(button.dataset.days)); loadMetrics(); }));
  [fromInput, throughInput].forEach(input => input.addEventListener('change', updatePresets));
  refresh.addEventListener('click', loadMetrics);
  setPreset(30);
  loadMetrics();
})();
