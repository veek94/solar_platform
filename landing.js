(() => {
  const resetToken = typeof location !== 'undefined' && location.search
    ? new URLSearchParams(location.search).get('reset') : '';
  if (resetToken && /^[A-Za-z0-9_-]{43}$/.test(resetToken)) {
    location.replace('/workspace#reset-password=' + resetToken);
    return;
  }
  const year = document.getElementById('year');
  if (year) year.textContent = String(new Date().getFullYear());

  if ('IntersectionObserver' in window && !matchMedia('(prefers-reduced-motion: reduce)').matches) {
    const observer = new IntersectionObserver(entries => entries.forEach(entry => {
      if (entry.isIntersecting) { entry.target.classList.add('shown'); observer.unobserve(entry.target); }
    }), { threshold: 0.12 });
    document.querySelectorAll('.reveal').forEach(element => observer.observe(element));
  } else document.querySelectorAll('.reveal').forEach(element => element.classList.add('shown'));

  const trafficSource = () => {
    if (!document.referrer) return 'direct';
    try {
      const host = new URL(document.referrer).hostname.toLowerCase();
      const matches = domain => host === domain || host.endsWith('.' + domain);
      if (host === location.hostname) return 'direct';
      if (matches('whatsapp.com') || matches('wa.me')) return 'whatsapp';
      if (['google.com', 'google.com.ng', 'bing.com', 'duckduckgo.com', 'yahoo.com'].some(matches)) return 'search';
      if (['facebook.com', 'instagram.com', 'linkedin.com', 'tiktok.com', 'x.com', 't.co'].some(matches)) return 'social';
      return 'referral';
    } catch { return 'unknown'; }
  };
  const postEvent = name => fetch('/api/public/event', {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(name === 'landing_view' ? { name, source: trafficSource() } : { name }), keepalive: true
  }).catch(() => {});

  document.querySelectorAll('[data-track]').forEach(element => element.addEventListener('click', () => postEvent(element.dataset.track)));
  postEvent('landing_view');

  const sizing = window.SunwiseEngineeringSizing;
  const projectPreview = document.querySelector('.preview');
  const previewLabel = document.querySelector('.preview-head span:first-child');
  const previewState = document.querySelector('.preview-head .live');
  if (previewLabel) previewLabel.textContent = 'Sample project workspace';
  if (previewState) previewState.innerHTML = '<i></i> Sample';

  const sampleProject = window.SunwiseSampleProject;
  if (sizing?.sizeSystem && sampleProject?.createSampleProject) {
    const { result, catalog } = sampleProject.createSampleProject(sizing);
    const format = (value, digits = 1) => Number(value).toLocaleString('en-NG', { maximumFractionDigits: digits, minimumFractionDigits: 0 });
    const sampleValues = {
      'sample-energy': `${format(result.loads.dailyWh / 1000)} kWh`,
      'sample-inverter': `${format(result.inverter.ratedVa / 1000)} kVA`,
      'sample-battery': `${format(result.bank.actualWh / 1000)} kWh`,
      'sample-pv': `${format(result.array.arrayWp / 1000)} kW`,
      'sample-peak': `${format(result.loads.peakW / 1000)} kW`,
      'sample-backup': `${format(result.loads.backupWh / 1000)} kWh`,
      'hero-sample-energy': `${format(result.loads.dailyWh / 1000)} kWh`,
      'hero-sample-inverter': `${format(result.inverter.ratedVa / 1000)} kVA`
    };
    for (const [id, value] of Object.entries(sampleValues)) {
      const element = document.getElementById(id);
      if (element) element.textContent = value;
    }
    const version = document.getElementById('sample-sizing-version');
    if (version) version.textContent = `Sizing ${result.sizingVersion} · illustrative catalog`;
    const download = document.getElementById('sample-quote-download');
    const status = document.getElementById('sample-quote-status');
    if (download && result.ok) {
      download.disabled = false;
      if (status) status.textContent = 'Ready to download. This illustrative preview has no prices and is not an installer-issued quote.';
      download.addEventListener('click', () => {
        const pdf = sampleProject.createSampleQuotePdf(result, catalog);
        const url = URL.createObjectURL(new Blob([pdf], { type: 'application/pdf' }));
        const link = document.createElement('a');
        link.href = url;
        link.download = 'sunwise-sample-quotation.pdf';
        link.click();
        window.setTimeout(() => URL.revokeObjectURL(url), 1000);
        if (status) status.textContent = 'Downloaded. This illustrative preview has no prices and is not an installer-issued quote.';
      });
    } else if (status) {
      status.textContent = 'The sample estimate is unavailable, so a quote preview cannot be created.';
    }
  } else if (projectPreview) {
    projectPreview.setAttribute('aria-label', 'Sample project workspace illustration. Sizing preview unavailable.');
    const status = document.getElementById('sample-quote-status');
    if (status) status.textContent = 'The sample sizing engine is unavailable, so a quote preview cannot be created.';
  }

  function moneyKobo(kobo) {
    return new Intl.NumberFormat('en-NG', { style: 'currency', currency: 'NGN', maximumFractionDigits: 0 }).format(Number(kobo) / 100);
  }

  const publicSizingForm = document.getElementById('public-sizing-form');
  const publicSizingState = document.getElementById('public-sizing-state');
  const publicSizingStatus = document.getElementById('public-sizing-status');
  const publicSizingResult = document.getElementById('public-sizing-result');
  const publicLeadRequest = document.getElementById('public-lead-request');
  const publicLeadForm = document.getElementById('public-lead-form');
  const publicLeadStatus = document.getElementById('public-lead-status');
  const calculatorPrivacy = document.getElementById('calculator-privacy');
  let leadRoutingEnabled = false;
  let latestSizingInput = null;
  if (publicSizingForm && publicSizingState && publicSizingStatus && publicSizingResult) {
    let sizingRevision = 0;
    const modePanels = [...publicSizingForm.querySelectorAll('[data-sizing-mode]')];
    const clearEstimate = () => {
      sizingRevision++;
      latestSizingInput = null;
      publicSizingResult.hidden = true;
      if (publicLeadRequest) publicLeadRequest.hidden = true;
      publicSizingStatus.textContent = '';
    };
    const updateSizingMode = () => {
      const mode = new FormData(publicSizingForm).get('mode') || 'loads';
      for (const panel of modePanels) {
        const active = panel.dataset.sizingMode === mode;
        panel.disabled = !active;
        panel.hidden = !active;
      }
      clearEstimate();
    };
    publicSizingForm.addEventListener('input', clearEstimate);
    publicSizingForm.querySelectorAll('input[name="mode"]').forEach(input => input.addEventListener('change', updateSizingMode));
    updateSizingMode();
    fetch('/peak-sun-hours.json', { headers: { Accept: 'application/json' }, cache: 'force-cache' }).then(response => {
      if (!response.ok) throw new Error('Solar-resource data unavailable');
      return response.json();
    }).then(resources => {
      const multiWordStates = { AKWAIBOM: 'Akwa Ibom', CROSSRIVER: 'Cross River', FCT: 'FCT (Abuja)' };
      for (const [code, details] of Object.entries(resources.states || {}).sort(([a], [b]) => a.localeCompare(b))) {
        const name = multiWordStates[code] || `${code[0]}${code.slice(1).toLowerCase()}`;
        publicSizingState.add(new Option(details.capital ? `${name} · ${details.capital}` : name, code));
      }
    }).catch(() => {
      publicSizingState.disabled = true;
      publicSizingStatus.textContent = 'State solar-resource data could not be loaded. Try again later.';
    });

    const formatSizingValue = value => Number(value).toLocaleString('en-NG', { maximumFractionDigits: 2, minimumFractionDigits: 0 });
    const showSizingRange = range => `${formatSizingValue(range.minimum)}–${formatSizingValue(range.roundedEstimate)}`;
    publicSizingForm.addEventListener('submit', async event => {
      event.preventDefault();
      const button = document.getElementById('public-sizing-submit');
      if (button?.disabled) return;
      if (button) button.disabled = true;
      clearEstimate();
      const submittedRevision = sizingRevision;
      publicSizingStatus.textContent = 'Calculating your estimate…';
      try {
        const form = new FormData(publicSizingForm);
        const mode = String(form.get('mode') || 'loads');
        const input = mode === 'battery'
          ? {
            mode: 'battery',
            batteryKwh: Number(form.get('batteryKwh')),
            inverterKva: Number(form.get('inverterKva')),
            rechargeDays: Number(form.get('rechargeDays')),
            peakSunHoursOverride: form.get('peakSunHoursOverride') ? Number(form.get('peakSunHoursOverride')) : null,
            state: String(form.get('state') || '')
          }
          : {
            mode: 'loads',
            dailyEnergyKwh: Number(form.get('dailyEnergyKwh')),
            peakLoadKw: Number(form.get('peakLoadKw')),
            backupHours: Number(form.get('backupHours')),
            backupLoadKw: form.get('backupLoadKw') ? Number(form.get('backupLoadKw')) : null,
            state: String(form.get('state') || '')
          };
        const response = await fetch('/api/public/size', {
          method: 'POST', headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(input)
        });
        const result = await response.json();
        if (submittedRevision !== sizingRevision) return;
        if (!response.ok) throw new Error(result.error || 'Could not calculate the estimate.');
        const batteryMode = result.mode === 'battery-recharge';
        document.getElementById('public-sizing-inverter-label').textContent = batteryMode ? 'Inverter entered' : 'Inverter';
        document.getElementById('public-sizing-battery-label').textContent = batteryMode ? 'Battery entered' : 'Battery';
        document.getElementById('public-sizing-inverter').textContent = batteryMode ? formatSizingValue(result.inverterKva) : showSizingRange(result.ranges.inverterKva);
        document.getElementById('public-sizing-battery').textContent = batteryMode ? formatSizingValue(result.batteryKwh) : showSizingRange(result.ranges.batteryKwh);
        document.getElementById('public-sizing-array').textContent = showSizingRange(result.ranges.arrayKwp);
        document.getElementById('public-sizing-context').textContent = batteryMode
          ? `${formatSizingValue(result.batteryKwh)} kWh battery · ${formatSizingValue(result.inverterKva)} kVA inverter · recharge in ${result.rechargeDays} sunny day(s) · ${result.stateCode}`
          : `${formatSizingValue(result.dailyEnergyKwh)} kWh/day · ${formatSizingValue(result.backupEnergyKwh)} kWh across ${result.backupHours} backup hours · ${result.stateCode}. ${result.backupProfile === 'flat-daily-average' ? 'Backup uses your daily consumption spread evenly across 24 hours.' : 'Backup uses your average essential load.'} Solar sizing allows one sunny day after the outage for ordinary use and recharging.`;
        document.getElementById('public-sizing-sun-hours').textContent = `${formatSizingValue(result.peakSunHours)} peak sun-hours/day · ${result.peakSunHoursSource}`;
        document.getElementById('public-sizing-disclaimer').textContent = result.disclaimer;
        latestSizingInput = batteryMode ? null : {
          dailyEnergyKwh: input.dailyEnergyKwh,
          peakLoadKw: input.peakLoadKw,
          backupHours: input.backupHours,
          state: input.state
        };
        if (publicLeadRequest) publicLeadRequest.hidden = !leadRoutingEnabled || batteryMode;
        publicSizingResult.hidden = false;
        publicSizingStatus.textContent = leadRoutingEnabled && !batteryMode
          ? 'Estimate ready. Your contact details will stay private unless you separately submit a request below.'
          : 'Estimate ready. No contact details or lead were collected.';
      } catch (error) {
        if (submittedRevision === sizingRevision) publicSizingStatus.textContent = error.message;
      } finally {
        if (button?.isConnected) button.disabled = false;
      }
    });
  }

  publicLeadForm?.addEventListener('submit', async event => {
    event.preventDefault();
    if (!latestSizingInput || !leadRoutingEnabled) return;
    const button = document.getElementById('public-lead-submit');
    if (button) button.disabled = true;
    if (publicLeadStatus) publicLeadStatus.textContent = 'Sending your request…';
    try {
      const form = new FormData(publicLeadForm);
      const response = await fetch('/api/public/lead', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          ...latestSizingInput,
          stateCode: latestSizingInput.state,
          name: String(form.get('name') || ''),
          phone: String(form.get('phone') || ''),
          email: String(form.get('email') || ''),
          city: String(form.get('city') || ''),
          consentToShare: form.get('consentToShare') === 'on'
        })
      });
      const result = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(result.error || 'Could not send your installer request.');
      if (publicLeadStatus) publicLeadStatus.textContent = result.message || 'Your request has been received.';
      publicLeadForm.querySelectorAll('input, button').forEach(input => { input.disabled = true; });
    } catch (error) {
      if (publicLeadStatus) publicLeadStatus.textContent = error.message || 'Could not send your installer request.';
      if (button) button.disabled = false;
    }
  });

  function addProof(entries) {
    const host = document.getElementById('proof-content');
    if (!host || !Array.isArray(entries) || !entries.length) return;
    host.replaceChildren();
    const grid = document.createElement('div');
    grid.className = 'proof-grid';
    for (const entry of entries) {
      if (entry?.verified !== true || entry?.permission !== true) continue;
      const card = document.createElement('article');
      card.className = 'proof-card';
      const quote = document.createElement('blockquote');
      quote.textContent = entry.statement;
      const cite = document.createElement('cite');
      cite.textContent = [entry.displayName, entry.role].filter(Boolean).join(' · ');
      card.append(quote, cite);
      grid.append(card);
    }
    if (grid.childElementCount) host.append(grid);
    else host.innerHTML = '<div class="proof-empty"><h3>Founding Installer programme</h3><p><strong id="founding-slots-proof">—</strong> places remain in the founding cohort. No installer testimonials or customer results have been published yet.</p></div>';
  }

  function setWhatsApp(phone) {
    if (!phone) return;
    const digits = phone.replace(/\D/g, '');
    const url = `https://wa.me/${digits}?text=${encodeURIComponent('Hello Sunwise, I would like to learn about the solar installer workspace.')}`;
    for (const id of ['hero-whatsapp', 'footer-whatsapp']) {
      const button = document.getElementById(id);
      if (button) { button.href = url; button.hidden = false; }
    }
  }

  fetch('/api/public/landing', { headers: { Accept: 'application/json' } }).then(response => {
    if (!response.ok) throw new Error('Landing config unavailable');
    return response.json();
  }).then(({ pricing, proof, business, foundingSlotsRemaining, leadRoutingEnabled: enabled }) => {
    leadRoutingEnabled = enabled === true;
    if (calculatorPrivacy && leadRoutingEnabled) calculatorPrivacy.textContent = 'Your estimate inputs stay in this browser. Contact details are collected only if you separately submit a request to matched installers.';
    if (publicLeadRequest) publicLeadRequest.hidden = !leadRoutingEnabled || !latestSizingInput;
    const freeLimit = document.getElementById('free-project-limit');
    if (freeLimit) freeLimit.textContent = String(pricing.free_max_active_projects);
    const monthly = document.getElementById('pro-monthly-price');
    if (monthly) monthly.textContent = `${moneyKobo(pricing.pro_monthly_kobo)} / month`;
    const yearly = document.getElementById('pro-yearly-price');
    if (yearly) yearly.textContent = `${moneyKobo(pricing.pro_yearly_kobo)} / year`;
    const proofSlots = document.getElementById('founding-slots-proof');
    if (proofSlots) proofSlots.textContent = String(foundingSlotsRemaining);
    const program = document.getElementById('founding-program-note');
    if (program && foundingSlotsRemaining > 0) {
      program.textContent = `${foundingSlotsRemaining} founding places remain. The pilot configuration includes ${pricing.founding_free_days} days free.`;
      program.hidden = false;
    }
    addProof(proof);
    if (business) {
      const operator = document.getElementById('footer-operator');
      if (operator) operator.textContent = `${business.registeredName} · RC ${business.registrationNumber} · ${business.businessAddress} · ${business.contactEmail}`;
      const privacy = document.getElementById('privacy-link');
      const terms = document.getElementById('terms-link');
      if (privacy && terms) {
        privacy.href = business.privacyUrl;
        terms.href = business.termsUrl;
        document.getElementById('footer-legal-links').hidden = false;
      }
      setWhatsApp(business.whatsappE164);
    }
  }).catch(() => {
    const monthly = document.getElementById('pro-monthly-price');
    if (monthly) monthly.textContent = 'Price unavailable';
  });

  if ('IntersectionObserver' in window) {
    const pricingSection = document.getElementById('pricing');
    if (pricingSection) {
      const observer = new IntersectionObserver(entries => {
        if (entries.some(entry => entry.isIntersecting)) { postEvent('pricing_view'); observer.disconnect(); }
      }, { threshold: 0.25 });
      observer.observe(pricingSection);
    }
  }
})();
