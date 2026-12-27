/* Survey window, load profile and solar-resource provenance. Loaded after app.js. */
(function () {
  'use strict';
  const FALLBACK_PSH = 4.5;
  const NIGERIAN_STATES = ['Abia','Adamawa','Akwa Ibom','Anambra','Bauchi','Bayelsa','Benue','Borno','Cross River','Delta','Ebonyi','Edo','Ekiti','Enugu','FCT','Gombe','Imo','Jigawa','Kaduna','Kano','Katsina','Kebbi','Kogi','Kwara','Lagos','Nasarawa','Niger','Ogun','Ondo','Osun','Oyo','Plateau','Rivers','Sokoto','Taraba','Yobe','Zamfara'];
  const EMPTY_RESOURCE = { states: {}, source: 'NASA POWER', period: '2015–2024', plane: 'horizontal' };
  let sunHours = EMPTY_RESOURCE;

  fetch('/peak-sun-hours.json', { credentials: 'same-origin' })
    .then(response => response.ok ? response.json() : null)
    .then(data => {
      if (!data || !data.states) return;
      sunHours = data;
      const form = currentForm(), entry = sunHours.states?.[safeCode(form?.elements.state?.value)];
      if (form && entry && form.dataset.pshOverride !== 'true' && form.elements.psh) {
        form.elements.psh.value = String(entry.design);
        form.dataset.statePshValue = String(entry.design);
        refreshSurveyGuidance(form);
        if (form.id === 'new-project-form') updateSizing();
      }
    })
    .catch(() => {});

  function currentForm() {
    return document.querySelector('#new-project-form, #edit-project-survey-form');
  }
  function number(form, key, fallback) {
    const value = Number(form?.elements[key]?.value);
    return Number.isFinite(value) ? value : fallback;
  }
  function selectedWindow(form) {
    const aggregate = form?.elements.surveyMode?.value === 'aggregate';
    return { start: number(form, 'backupStart', aggregate ? 18 : 0), end: number(form, 'backupEnd', aggregate ? 2 : 24) };
  }
  function friendlySizingError(error, form) {
    const match = /^appliances\[(\d+)\]\.hoursInWindow$/.exec(String(error?.field || ''));
    if (!match) return error?.message || 'Check the survey values and try again.';
    const index = Number(match[1]);
    const row = form?.querySelectorAll('.appliance-item')?.[index];
    const name = row?.querySelector('[name="appliance-name"]')?.value?.trim() || `Appliance ${index + 1}`;
    const limits = /\[(\d+(?:\.\d+)?),\s*(\d+(?:\.\d+)?)\]/.exec(String(error.message || ''));
    const windowChoice = selectedWindow(form);
    const max = limits ? Number(limits[2]) : window.SunwiseEngineeringSizing.windowHours(windowChoice.start, windowChoice.end).length;
    return `The standby time for ${name} must be 0 to ${max} hours for this backup window. Reduce it or choose a longer backup window.`;
  }
  function renderSizingError(preview, error, form) {
    if (!preview) return;
    preview.querySelector('.sizing-input-error')?.remove();
    const previousEstimate = preview.querySelector('.sizing-result');
    const notice = document.createElement('div');
    notice.className = 'notice sizing-input-error';
    notice.setAttribute('role', 'status');
    notice.textContent = friendlySizingError(error, form)
      + (previousEstimate ? ' The previous estimate remains visible until you correct the survey inputs.' : '');
    if (previousEstimate) preview.prepend(notice);
    else preview.replaceChildren(notice);
  }
  function selectedProfile(form) {
    const pct = key => number(form, `profile${key[0].toUpperCase()}${key.slice(1)}`, { night: 25, day: 50, evening: 25 }[key]);
    const raw = { night: pct('night'), day: pct('day'), evening: pct('evening') };
    const total = raw.night + raw.day + raw.evening;
    if (Object.values(raw).some(value => value < 0 || value > 100) || Math.abs(total - 100) > 0.001) {
      return { error: 'Load profile shares must each be between 0% and 100% and total exactly 100%.' };
    }
    return { value: Object.fromEntries(Object.entries(raw).map(([key, value]) => [key, value / 100])) };
  }
  function contextFor(form) {
    const profile = selectedProfile(form);
    return { window: selectedWindow(form), profile: profile.value || { night: 0.25, day: 0.5, evening: 0.25 }, offGrid: true };
  }
  function safeCode(state) {
    return String(state || '').normalize('NFKD').replace(/[^A-Za-z0-9]/g, '').toUpperCase();
  }
  function resourceFor(form) {
    const state = form?.elements.state?.value || '';
    const entry = sunHours.states?.[safeCode(state)];
    const manual = Number(form?.elements.psh?.value);
    const isOverride = form?.dataset.pshOverride === 'true'
      || (form?.dataset.statePshValue && Number(form.dataset.statePshValue) !== manual);
    if (entry && Number.isFinite(entry.design) && !isOverride) return { value: entry.design, source: `${entry.source || sunHours.source || 'NASA POWER'} · ${sunHours.period || '2015–2024'} · horizontal plane`, verified: true };
    if (entry && isOverride) return { value: manual, source: `Installer override · NASA POWER reference ${entry.design} peak sun hours for ${entry.capital || state}`, verified: false };
    const value = Number.isFinite(manual) && manual > 0 ? manual : FALLBACK_PSH;
    return { value, source: `Unverified installer estimate · ${value} peak sun hours`, verified: false };
  }
  function sizingBasisMarkup(snapshot = {}) {
    const params = snapshot.designParams || snapshot.params || {};
    const labels = [
      ['inverterPowerFactorPct', 'Power factor', '%'], ['inverterMarginPct', 'Inverter headroom', '%'],
      ['inverterEfficiencyPct', 'Inverter efficiency', '%'], ['batteryUsablePct', 'Usable battery capacity', '%'],
      ['pvPerformancePct', 'Solar performance after losses', '%'], ['minInverter', 'Minimum inverter', ' kVA'],
      ['minBattery', 'Minimum battery', ' kWh'], ['minPv', 'Minimum solar array', ' kW'],
      ['inverterStep', 'Inverter rounding step', ' kVA'], ['batteryStep', 'Battery rounding step', ' kWh'],
      ['pvStep', 'Solar rounding step', ' kW']
    ];
    const assumptions = labels.filter(([key]) => Number.isFinite(Number(params[key]))).map(([key, label, unit]) => `<span><strong>${esc(label)}</strong> ${esc(params[key])}${unit}</span>`).join('');
    const windowChoice = snapshot.backupWindow || {}, profile = snapshot.loadProfile || {};
    const time = value => `${String(Math.max(0, Math.min(24, Number(value) || 0)).toString().padStart(2, '0'))}:00`;
    const hasWindow = Number.isFinite(Number(windowChoice.start)) && Number.isFinite(Number(windowChoice.end));
    const profileMarkup = ['night', 'day', 'evening'].filter(key => Number.isFinite(Number(profile[key]))).map(key => `<span><strong>${key[0].toUpperCase()}${key.slice(1)}</strong> ${Math.round(Number(profile[key]) * 100)}%</span>`).join('');
    const psh = Number(snapshot.peakSunHours);
    const version = snapshot.sizingVersion || window.SunwiseSizing?.DESIGN_SIZING_VERSION || window.SunwiseSizing?.SIZING_VERSION || 'version unavailable';
    return `<section class="notice sizing-basis" aria-label="Sizing assumptions and verification"><details class="calculation-details" open><summary>Sizing assumptions &amp; verification</summary><div class="calculation-params-readonly"><span><strong>Sizing version</strong> ${esc(version)}</span><span><strong>Peak sun hours</strong> ${Number.isFinite(psh) ? `${esc(psh)} h/day` : 'not recorded'} · ${esc(snapshot.pshSource || 'Unverified installer estimate')}</span>${hasWindow ? `<span><strong>Backup window</strong> ${esc(time(windowChoice.start))}–${esc(time(windowChoice.end))}</span>` : ''}${profileMarkup}${assumptions}</div></details><p class="calculation-footnote">Draft for installer review. Verify surge, compatibility, string layout, cable and breaker on site.</p></section>`;
  }
  function appendSizingBasis(host, snapshot) {
    if (!host) return;
    host.querySelector('.sizing-basis')?.remove();
    host.insertAdjacentHTML('beforeend', sizingBasisMarkup(snapshot));
  }
  function appendLiveSizingBasis(form) {
    const preview = form?.querySelector('#sizing-preview');
    if (!preview) return;
    const selected = refreshSurveyGuidance(form);
    if (selected.profile.error) return;
    const params = sizingParamsFromForm(form), resource = selected.selected;
    preview.querySelector('.solar-recovery-basis')?.remove();
    preview.insertAdjacentHTML('beforeend', '<p class="notice solar-recovery-basis"><strong>Solar recharge estimate.</strong> The array target allows one sunny day after the outage to cover ordinary use and replace the energy used during backup. If the array is smaller, review panel count, allow more recharge time, or check whether a compatible grid charger is available.</p>');
    appendSizingBasis(preview, {
      sizingVersion: window.SunwiseSizing.DESIGN_SIZING_VERSION,
      designParams: params,
      peakSunHours: number(form, 'psh', resource.value) || resource.value,
      pshSource: resource.source,
      backupWindow: selectedWindow(form),
      loadProfile: selected.profile.value
    });
  }
  function profileFields(project = {}, form) {
    const aggregate = form?.elements.surveyMode?.value === 'aggregate';
    const window = project.backupWindow || (aggregate ? { start: 18, end: 2 } : { start: 0, end: 24 });
    const profile = project.loadProfile || { night: 0.25, day: 0.5, evening: 0.25 };
    const hourOptions = (selected, allow24 = false) => Array.from({ length: allow24 ? 25 : 24 }, (_, hour) => `<option value="${hour}" ${Number(selected) === hour ? 'selected' : ''}>${String(hour).padStart(2, '0')}:00</option>`).join('');
    return `<section class="backup-profile-card" aria-labelledby="backup-profile-title"><div><h3 id="backup-profile-title">Backup use profile</h3><p>Estimate how much energy the battery must supply during the selected hours. For aggregate surveys, the day, evening and night shares shape the hourly load estimate.</p></div><div class="form-grid"><label class="form-field"><span>Backup starts</span><select name="backupStart">${hourOptions(window.start ?? (aggregate ? 18 : 0))}</select></label><label class="form-field"><span>Backup ends</span><select name="backupEnd">${hourOptions(window.end ?? (aggregate ? 2 : 24), true)}</select></label><label class="form-field"><span>Night use · 00:00–06:00 (%)</span><input name="profileNight" type="number" min="0" max="100" step="1" value="${Math.round((profile.night ?? 0.25) * 100)}"></label><label class="form-field"><span>Day use · 06:00–18:00 (%)</span><input name="profileDay" type="number" min="0" max="100" step="1" value="${Math.round((profile.day ?? 0.5) * 100)}"></label><label class="form-field"><span>Evening use · 18:00–24:00 (%)</span><input name="profileEvening" type="number" min="0" max="100" step="1" value="${Math.round((profile.evening ?? 0.25) * 100)}"></label></div><p class="load-profile-total" aria-live="polite"></p><small>Use appliance-specific standby hours in detailed surveys. The profile is an estimate when only total daily energy is known.</small></section>`;
  }
  function attachSurveyFields(form, project = {}) {
    const host = form?.querySelector('#appliances-host');
    if (!form || !host || form.querySelector('.backup-profile-card')) return;
    if (!form.elements.state) {
      host.insertAdjacentHTML('beforebegin', `<label class="form-field solar-resource-state"><span>State used for solar resource estimate</span><select name="state">${NIGERIAN_STATES.map(state => `<option value="${esc(state)}" ${state === project.state ? 'selected' : ''}>${esc(state)}</option>`).join('')}</select></label>`);
    }
    host.insertAdjacentHTML('afterend', profileFields(project, form));
    form.elements.psh?.insertAdjacentHTML('afterend', '<small class="sun-hours-source"></small>');
    const pshInput = form.elements.psh;
    if (pshInput && project.psh != null) pshInput.value = project.psh;
    const solarResource = sunHours.states?.[safeCode(form.elements.state?.value)];
    if (pshInput && solarResource && project.pshSource?.startsWith('NASA POWER')) {
      pshInput.value = String(solarResource.design);
      form.dataset.statePshValue = String(solarResource.design);
    }
    refreshSurveyGuidance(form);
  }
  function refreshSurveyGuidance(form) {
    const profile = selectedProfile(form), status = form.querySelector('.load-profile-total');
    const values = ['profileNight', 'profileDay', 'profileEvening'].map(key => number(form, key, 0));
    const total = values.reduce((sum, value) => sum + value, 0);
    if (status) {
      status.textContent = profile.error || `Total: ${total}%${Math.abs(total - 100) < 0.001 ? ' · balanced' : ' · adjust to 100%'}`;
      status.classList.toggle('is-invalid', !!profile.error);
    }
    const selected = resourceFor(form), note = form.querySelector('.sun-hours-source');
    if (note) note.textContent = `${selected.source}${selected.verified ? ' · NASA horizontal-plane data; confirm tilt and site conditions.' : ' · State-specific climate data has not been generated yet.'}`;
    return { profile, selected };
  }
  function calculateDesignForSurvey(appliances, psh, params) {
    const form = currentForm(), metadata = resourceFor(form), chosenPsh = Number(form?.elements.psh?.value) || Number(psh) || metadata.value;
    const { profile } = refreshSurveyGuidance(form || document.createElement('form'));
    if (profile.error) throw new RangeError(profile.error);
    return window.SunwiseSizing.calculateDesign(appliances.map((appliance, index) => {
      const inferred = window.SunwiseSizing.inferredSurgeMultiplier(appliance.name);
      return { ...appliance, isMotor: appliance.isMotor ?? (inferred > 0), surgeMult: (appliance.surgeMult ?? inferred) || 1,
        name: appliance.name || `Appliance ${index + 1}` };
    }), chosenPsh, params || currentSizingDefaults(), contextFor(form));
  };
  function calculateAggregateDesignForSurvey(load, psh, params) {
    const form = currentForm(), metadata = resourceFor(form), chosenPsh = Number(form?.elements.psh?.value) || Number(psh) || metadata.value;
    const { profile } = refreshSurveyGuidance(form || document.createElement('form'));
    if (profile.error) throw new RangeError(profile.error);
    return window.SunwiseSizing.calculateAggregateLoadDesign(load, chosenPsh, params || currentSizingDefaults(), contextFor(form));
  }
  window.SunwiseSurveyEngineering = Object.freeze({
    friendlySizingError,
    renderSizingError,
    calculateDesign: calculateDesignForSurvey,
    calculateAggregateLoadDesign: calculateAggregateDesignForSurvey
  });

  window.SunwiseAppHandlers.extend("aggregateLoadBreakdownMarkup", () => function (design, psh, params, load) {
    const form = currentForm(), windowChoice = load.backupWindow || selectedWindow(form), profile = load.profile || selectedProfile(form).value || { night: 0.25, day: 0.5, evening: 0.25 };
    const windowLength = window.SunwiseEngineeringSizing.windowHours(windowChoice.start, windowChoice.end).length;
    const rows = [
      ['Daily energy use', 'Customer-supplied energy used to shape hourly consumption.', `${load.dailyEnergyKwh} kWh/day entered`],
      ['Peak load', 'Customer-supplied simultaneous load; motor starting current is not estimated in aggregate mode.', `${load.peakLoadKw} kW entered`],
      ['Battery energy for backup', `Sum the profile-weighted hourly energy within the selected ${windowLength}-hour backup window.`, `${design.backupEnergy} kWh estimated`],
      ['Inverter size', 'Convert peak load to kVA using power factor, add headroom, then round up.', `(${load.peakLoadKw} ÷ ${params.inverterPowerFactorPct}%) × (1 + ${params.inverterMarginPct}%) → ${design.inverter} kVA`],
      ['Battery size', 'Allow for inverter conversion loss and the usable share of battery capacity.', `${design.backupEnergy} kWh ÷ (${params.inverterEfficiencyPct}% efficiency × ${params.batteryUsablePct}% usable) → ${design.battery} kWh`],
      ['Solar panel array', `Account for ${Math.round((profile.night + profile.evening) * 100)}% of daily energy assigned to night and evening battery use, then apply peak sun hours and solar performance after losses.`, `${load.dailyEnergyKwh} kWh ÷ (${psh} sun hours × ${params.pvPerformancePct}% performance) plus ${design.recovery?.rechargeSolarKwh ?? 0} kWh to recharge after the outage → ${design.pv} kWp`]
    ];
    return rows.map(([title, plain, result]) => `<div class="calculation-row"><strong>${title}</strong><span class="calculation-explanation">${plain}</span><span class="calculation-result"><b>For this survey</b>${result}</span></div>`).join('');
  });


  window.SunwiseAppHandlers.extend("newProjectModal", next => function (...args) {
    next(...args);
    const form = document.querySelector('#new-project-form');
    attachSurveyFields(form);
    const state = form?.elements.state;
    if (state && form.elements.psh) {
      const entry = sunHours.states?.[safeCode(state.value)];
      if (entry?.design) {
        form.elements.psh.value = String(entry.design);
        form.dataset.statePshValue = String(entry.design);
      }
    }
  });

  window.SunwiseAppHandlers.extend("editProjectSurveyModal", next => function (id) {
    next(id);
    attachSurveyFields(document.querySelector('#edit-project-survey-form'), findProject(id) || {});
  });


  window.SunwiseAppHandlers.extend("updateSizing", next => function (...args) {
    const form = currentForm();
    if (form) refreshSurveyGuidance(form);
    try { const result = next(...args); appendLiveSizingBasis(form); return result; }
    catch (error) {
      const preview = form?.querySelector('#sizing-preview');
      renderSizingError(preview, error, form);
    }
  });

  window.SunwiseAppHandlers.extend("updateAggregatePreview", next => function (form) {
    refreshSurveyGuidance(form);
    try { const result = next(form); appendLiveSizingBasis(form); return result; }
    catch (error) {
      const preview = form?.querySelector('#sizing-preview');
      renderSizingError(preview, error, form);
    }
  });

  function saveAssumptions(project, form) {
    const selected = refreshSurveyGuidance(form), windowChoice = selectedWindow(form), hours = window.SunwiseEngineeringSizing.windowHours(windowChoice.start, windowChoice.end).length;
    project.backupWindow = windowChoice;
    project.loadProfile = selected.profile.value;
    project.backup = hours;
    project.pshSource = selected.selected.source;
    project.pshVerified = selected.selected.verified;
    project.designAssumptions = { ...(project.designParams || {}), designParams: { ...(project.designParams || {}) }, peakSunHours: Number(form.elements.psh?.value) || selected.selected.value,
      pshSource: project.pshSource, pshVerified: project.pshVerified, backupWindow: windowChoice, loadProfile: project.loadProfile,
      sizingVersion: project.design?.sizingVersion || window.SunwiseSizing.SIZING_VERSION };
    if (project.aggregateLoad) {
      project.aggregateLoad.backupHours = hours;
      project.aggregateLoad.backupWindow = windowChoice;
      project.aggregateLoad.profile = project.loadProfile;
    }
    project.design.assumptionsSnapshot = structuredClone(project.designAssumptions);
  }

  window.SunwiseAppHandlers.extend("createProject", next => function (form) {
    const profileState = refreshSurveyGuidance(form);
    if (profileState.profile.error) { toast(profileState.profile.error, true); return; }
    const before = new Set(db.projects.map(project => project.id));
    try { next(form); } catch (error) { toast(friendlySizingError(error, form), true); return; }
    const project = db.projects.find(candidate => !before.has(candidate.id));
    if (!project) return;
    saveAssumptions(project, form);
    saveState();
  });

  window.SunwiseAppHandlers.extend("saveProjectSurvey", next => function (form) {
    const profileState = refreshSurveyGuidance(form);
    if (profileState.profile.error) { toast(profileState.profile.error, true); return; }
    const project = findProject(form.elements.projectId?.value), previous = project ? structuredClone(project) : null;
    try { next(form); } catch (error) {
      if (project && previous) Object.assign(project, previous);
      toast(friendlySizingError(error, form), true);
      return;
    }
    if (project) {
      if (form.elements.state?.value) project.state = String(form.elements.state.value);
      saveAssumptions(project, form);
      if (project.surveyMode === 'aggregate' && project.aggregateLoad) project.design = calculateAggregateLoadDesign(project.aggregateLoad, project.psh, project.designParams, contextFor(form));
      else project.design = calculateDesign(project.appliances, project.psh, project.designParams, contextFor(form));
      project.design.installation = installationInputsFromForm(form);
      project.quoteSizingWarnings = window.SunwiseQuoteReview.planCatalogEquipment(project.design, db.catalog).warnings;
      saveState();
      detailTab = 'survey';
      renderProjectModal(project);
    }
  });


  window.SunwiseAppHandlers.extend("aggregateLoadValues", next => function (form) {
    const state = refreshSurveyGuidance(form);
    if (state.profile.error) return { error: state.profile.error };
    const result = next(form);
    if (!result.error) result.value.backupHours = window.SunwiseEngineeringSizing.windowHours(...Object.values(selectedWindow(form))).length;
    return result;
  });


  window.SunwiseAppHandlers.extend("renderProjectModal", next => function (project) {
    const result = next(project);
    if (project && project.design) {
      const snapshot = project.design?.assumptionsSnapshot || project.designAssumptions || {};
      const basis = { ...snapshot, sizingVersion: snapshot.sizingVersion || project.design.sizingVersion,
        designParams: snapshot.designParams || project.designParams || snapshot,
        peakSunHours: snapshot.peakSunHours ?? project.psh,
        pshSource: snapshot.pshSource || project.pshSource,
        backupWindow: snapshot.backupWindow || project.backupWindow,
        loadProfile: snapshot.loadProfile || project.loadProfile };
      if (detailTab === 'quote') appendSizingBasis(document.querySelector('.modal .portal-preview'), basis);
      else if (detailTab === 'survey') appendSizingBasis(document.querySelector('.modal .modal-body'), basis);
    }
    return result;
  });

  window.SunwiseAppHandlers.extend("renderCustomerPortal", next => function (data, error = '') {
    const result = next(data, error);
    const hero = document.querySelector('.customer-page .portal-hero');
    const project = data?.project, stored = project?.design?.assumptionsSnapshot || {};
    if (project?.design && hero && !error) appendSizingBasis(hero, { ...stored,
      sizingVersion: stored.sizingVersion || project.design.sizingVersion,
      designParams: stored.designParams || project.designParams || stored,
      peakSunHours: stored.peakSunHours ?? project.psh,
      pshSource: stored.pshSource || project.pshSource,
      backupWindow: stored.backupWindow || project.backupWindow,
      loadProfile: stored.loadProfile || project.loadProfile });
    return result;
  });

  document.addEventListener('input', event => {
    if (event.target.name === 'psh' && event.target.form) event.target.form.dataset.pshOverride = 'true';
    if (!event.target.closest('.backup-profile-card')) return;
    const form = event.target.form;
    refreshSurveyGuidance(form);
    if (form?.id === 'new-project-form') updateSizing();
    else if (form?.elements.surveyMode?.value === 'aggregate') updateAggregatePreview(form);
  });
  document.addEventListener('change', event => {
    const form = event.target.form;
    if (!form) return;
    if (event.target.name === 'surveyMode' && !form.dataset.backupWindowCustomized && event.target.value === 'aggregate') {
      form.elements.backupStart.value = '18';
      form.elements.backupEnd.value = '2';
      if (form.elements.aggregateBackupHours) form.elements.aggregateBackupHours.value = '8';
      setTimeout(() => { if (form.isConnected) updateSizing(); }, 0);
    }
    if (!['backupStart', 'backupEnd', 'profileNight', 'profileDay', 'profileEvening', 'state'].includes(event.target.name)) return;
    const resource = resourceFor(form);
    if (['backupStart', 'backupEnd'].includes(event.target.name)) form.dataset.backupWindowCustomized = 'true';
    if (['backupStart', 'backupEnd'].includes(event.target.name) && form.elements.aggregateBackupHours) {
      form.elements.aggregateBackupHours.value = String(window.SunwiseEngineeringSizing.windowHours(...Object.values(selectedWindow(form))).length);
    }
    if (event.target.name === 'state') {
      form.dataset.pshOverride = 'false';
      const stateEntry = sunHours.states?.[safeCode(event.target.value)];
      if (stateEntry && form.elements.psh) {
        form.elements.psh.value = String(stateEntry.design);
        form.dataset.statePshValue = String(stateEntry.design);
      } else delete form.dataset.statePshValue;
    }
    refreshSurveyGuidance(form);
    if (form.id === 'new-project-form') updateSizing();
    else if (form.elements.surveyMode?.value === 'aggregate') updateAggregatePreview(form);
  });
  window.SunwiseSurveyAssumptions = { selectedWindow, selectedProfile, resourceFor, contextFor };
})();
