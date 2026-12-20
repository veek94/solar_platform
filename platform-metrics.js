(() => {
  const fromInput = document.getElementById('from-date');
  const throughInput = document.getElementById('through-date');
  const refresh = document.getElementById('refresh-metrics');
  const status = document.getElementById('metrics-status');
  const grid = document.getElementById('metrics-grid');
  const today = new Date();
  const isoDate = date => new Date(Date.UTC(date.getFullYear(), date.getMonth(), date.getDate())).toISOString().slice(0, 10);
  const todayValue = isoDate(today);
  const monthAgo = new Date(today);
  monthAgo.setDate(monthAgo.getDate() - 29);
  fromInput.value = isoDate(monthAgo);
  throughInput.value = todayValue;

  function formatValue(metric) {
    if (metric.value === null || metric.value === undefined || !Number.isFinite(Number(metric.value))) return 'Not available yet';
    if (metric.kind === 'ratio') return `${(Number(metric.value) * 100).toFixed(1)}%`;
    if (metric.kind === 'days') return `${Number(metric.value).toFixed(1)} days`;
    if (metric.kind === 'currency_kobo') return new Intl.NumberFormat('en-NG', { style: 'currency', currency: 'NGN', maximumFractionDigits: 0 }).format(Number(metric.value) / 100);
    return Number(metric.value).toLocaleString('en-NG', { maximumFractionDigits: 1 });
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
      const card = document.createElement('article');
      card.className = 'metric-card';
      const title = document.createElement('h2');
      title.textContent = metric.label;
      const value = document.createElement('strong');
      value.className = 'metric-value';
      value.textContent = formatValue(metric);
      card.append(title, value);
      if (Number.isFinite(metric.numerator) && Number.isFinite(metric.denominator)) {
        const count = document.createElement('p');
        count.className = 'metric-count';
        count.textContent = `${metric.numerator.toLocaleString('en-NG')} of ${metric.denominator.toLocaleString('en-NG')}`;
        card.append(count);
      } else if (Number.isFinite(metric.numeratorKobo) && Number.isFinite(metric.denominatorKobo)) {
        const count = document.createElement('p');
        count.className = 'metric-count';
        const money = valueKobo => new Intl.NumberFormat('en-NG', { style: 'currency', currency: 'NGN', maximumFractionDigits: 0 }).format(valueKobo / 100);
        count.textContent = `${money(metric.numeratorKobo)} of ${money(metric.denominatorKobo)}`;
        card.append(count);
      } else if (metric.kind === 'currency_kobo' && Number.isSafeInteger(metric.totalKobo) && Number.isSafeInteger(metric.activeInstallerMonths)) {
        const count = document.createElement('p');
        count.className = 'metric-count';
        const money = valueKobo => new Intl.NumberFormat('en-NG', { style: 'currency', currency: 'NGN', maximumFractionDigits: 0 }).format(valueKobo / 100);
        count.textContent = `${money(metric.totalKobo)} across ${metric.activeInstallerMonths.toLocaleString('en-NG')} active installer-months`;
        card.append(count);
      }
      const target = document.createElement('span');
      target.className = 'metric-target';
      target.textContent = metric.targetLabel || 'No target set';
      card.append(target);
      grid.append(card);
    }
  }

  async function loadMetrics() {
    if (!fromInput.value || !throughInput.value) {
      SunwiseFeedback.setStatus(status, 'Choose both dates.', 'failure');
      status.classList.add('error');
      return;
    }
    const endExclusive = new Date(`${throughInput.value}T00:00:00.000Z`);
    endExclusive.setUTCDate(endExclusive.getUTCDate() + 1);
    const params = new URLSearchParams({ from: fromInput.value, to: endExclusive.toISOString().slice(0, 10) });
    refresh.disabled = true;
    status.classList.remove('error');
    const finish = SunwiseFeedback.beginButton(refresh);
    SunwiseFeedback.setStatus(status, 'Loading aggregate metrics…', 'progress');
    try {
      const response = await fetch(`/api/admin/metrics?${params}`, { credentials: 'same-origin', headers: { Accept: 'application/json' } });
      const data = await response.json();
      if (!response.ok) {
        if (response.status === 401) throw new Error('Sign in to the platform metrics account, then reload this page.');
        if (response.status === 403) throw new Error('Platform metrics access is not enabled for this account.');
        throw new Error(data.error || 'Metrics could not be loaded.');
      }
      render(data.metrics);
      SunwiseFeedback.setStatus(status, `Showing ${data.window.from} through ${throughInput.value} · ${data.window.days} days`, 'success');
    } catch (error) {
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
    }
  }

  refresh.addEventListener('click', loadMetrics);
  loadMetrics();
})();
