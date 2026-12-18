(() => {
  const year = document.getElementById('year');
  if (year) year.textContent = String(new Date().getFullYear());

  if ('IntersectionObserver' in window && !matchMedia('(prefers-reduced-motion: reduce)').matches) {
    const observer = new IntersectionObserver(entries => entries.forEach(entry => {
      if (entry.isIntersecting) { entry.target.classList.add('shown'); observer.unobserve(entry.target); }
    }), { threshold: 0.12 });
    document.querySelectorAll('.reveal').forEach(element => observer.observe(element));
  } else document.querySelectorAll('.reveal').forEach(element => element.classList.add('shown'));

  const postEvent = name => fetch('/api/public/event', {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ name }), keepalive: true
  }).catch(() => {});

  document.querySelectorAll('[data-track]').forEach(element => element.addEventListener('click', () => postEvent(element.dataset.track)));
  postEvent('landing_view');

  const sizing = window.SunwiseEngineeringSizing;
  const projectPreview = document.querySelector('.preview');
  const previewLabel = document.querySelector('.preview-head span:first-child');
  const previewState = document.querySelector('.preview-head .live');
  if (previewLabel) previewLabel.textContent = 'Sample project workspace';
  if (previewState) previewState.innerHTML = '<i></i> Sample';

  if (sizing?.sizeSystem) {
    const panel = { id: 'sample-panel', wp: 550, voc: 49.5, vmp: 41.5, isc: 14, tcVoc: -0.0025, tcVmp: -0.0029 };
    const inverter = { id: 'sample-inverter', ratedVa: 2000, surgeVa: 4000, systemV: 24, costKobo: 1,
      vdcMax: 500, mpptMin: 120, mpptMax: 450, nMppt: 2, maxIscPerMppt: 30, maxPvInputW: 6000 };
    const catalog = {
      inverters: [inverter, { ...inverter, id: 'sample-inverter-5kva', ratedVa: 5000, surgeVa: 10000, systemV: 48 }],
      batteries: [
        { id: 'sample-battery-24v', chemistry: 'lifepo4', moduleV: 24, moduleAh: 100, maxDischargeA: 100, costKobo: 100 },
        { id: 'sample-battery-48v', chemistry: 'lifepo4', moduleV: 48, moduleAh: 100, maxDischargeA: 100, costKobo: 180 }
      ],
      panels: [panel], cableTable: [{ csa: 16, ampacity: 130 }, { csa: 35, ampacity: 200 }, { csa: 70, ampacity: 300 }]
    };
    const appliances = [
      { name: 'Freezer', qty: 1, watts: 150, isMotor: true, surgeMult: 5, hoursPerDay: 24, hoursInWindow: 6 },
      { name: 'Fan', qty: 2, watts: 60, isMotor: true, surgeMult: 2, hoursPerDay: 8, hoursInWindow: 6 },
      { name: 'Television', qty: 1, watts: 100, isMotor: false, hoursPerDay: 6, hoursInWindow: 4 },
      { name: 'LED bulb', qty: 4, watts: 10, isMotor: false, hoursPerDay: 6, hoursInWindow: 4 }
    ];
    const result = sizing.sizeSystem({ mode: 'detailed', appliances, window: { start: 18, end: 24 }, chemistry: 'lifepo4', psh: 4.5, offGrid: false, cableLengthM: 3 }, catalog);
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
  } else if (projectPreview) {
    projectPreview.setAttribute('aria-label', 'Sample project workspace illustration. Sizing preview unavailable.');
  }

  function moneyKobo(kobo) {
    return new Intl.NumberFormat('en-NG', { style: 'currency', currency: 'NGN', maximumFractionDigits: 0 }).format(Number(kobo) / 100);
  }

  const publicSizingForm = document.getElementById('public-sizing-form');
  const publicSizingState = document.getElementById('public-sizing-state');
  const publicSizingStatus = document.getElementById('public-sizing-status');
  const publicSizingResult = document.getElementById('public-sizing-result');
  if (publicSizingForm && publicSizingState && publicSizingStatus && publicSizingResult) {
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
      if (button) button.disabled = true;
      publicSizingStatus.textContent = 'Calculating your estimate…';
      publicSizingResult.hidden = true;
      try {
        const form = new FormData(publicSizingForm);
        const response = await fetch('/api/public/size', {
          method: 'POST', headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            dailyEnergyKwh: Number(form.get('dailyEnergyKwh')),
            peakLoadKw: Number(form.get('peakLoadKw')),
            backupHours: Number(form.get('backupHours')),
            state: String(form.get('state') || '')
          })
        });
        const result = await response.json();
        if (!response.ok) throw new Error(result.error || 'Could not calculate the estimate.');
        document.getElementById('public-sizing-inverter').textContent = showSizingRange(result.ranges.inverterKva);
        document.getElementById('public-sizing-battery').textContent = showSizingRange(result.ranges.batteryKwh);
        document.getElementById('public-sizing-array').textContent = showSizingRange(result.ranges.arrayKwp);
        document.getElementById('public-sizing-context').textContent = `${formatSizingValue(result.dailyEnergyKwh)} kWh/day · ${result.backupHours} backup hours · ${result.stateCode}`;
        document.getElementById('public-sizing-sun-hours').textContent = `${formatSizingValue(result.peakSunHours)} peak sun-hours/day · ${result.peakSunHoursSource}`;
        document.getElementById('public-sizing-disclaimer').textContent = result.disclaimer;
        publicSizingResult.hidden = false;
        publicSizingStatus.textContent = 'Estimate ready. No contact details or lead were collected.';
      } catch (error) {
        publicSizingStatus.textContent = error.message;
      } finally {
        if (button?.isConnected) button.disabled = false;
      }
    });
  }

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
  }).then(({ pricing, proof, business, foundingSlotsRemaining }) => {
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
