'use strict';

function normalizeApplianceKey(value) {
  return typeof value === 'string'
    ? value.normalize('NFKD').toLocaleLowerCase('en').replace(/[^a-z0-9]+/g, ' ').trim()
    : '';
}

function validWattage(value) {
  return typeof value === 'number' && Number.isFinite(value) && value > 0 && value <= 1_000_000;
}

function applyPriorSurveyWattageDefaults(draft, projects) {
  if (!draft || typeof draft !== 'object' || !Array.isArray(draft.appliances)) {
    throw new Error('A normalized survey draft is required.');
  }
  const surveys = (Array.isArray(projects) ? projects : []).filter(project =>
    project && project.surveyMode !== 'aggregate' && Array.isArray(project.appliances));
  function priorWattage(name) {
    const key = normalizeApplianceKey(name);
    if (!key) return null;
    // Workspace projects are kept newest-first. Search independently per appliance,
    // using the latest unambiguous positive value recorded for that exact name.
    for (const survey of surveys) {
      const matching = survey.appliances.filter(appliance => normalizeApplianceKey(appliance?.name) === key);
      if (!matching.length) continue;
      const known = matching.filter(appliance => validWattage(appliance?.watts));
      if (!known.length) continue;
      const values = new Set(known.map(appliance => appliance.watts));
      if (known.length !== matching.length || values.size !== 1) return { ambiguous: true };
      const projectName = typeof survey.name === 'string'
        ? survey.name.replace(/[\u0000-\u001f\u007f]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 160)
        : '';
      const projectCreatedAt = typeof survey.createdAt === 'string' && Number.isFinite(Date.parse(survey.createdAt))
        ? new Date(survey.createdAt).toISOString()
        : null;
      return { watts: known[0].watts, projectName: projectName || 'Saved survey', projectCreatedAt };
    }
    return null;
  }
  const wattageDefaults = [];
  const appliances = draft.appliances.map((appliance, applianceIndex) => {
    if (appliance.watts !== null) return appliance;
    const match = priorWattage(appliance.name);
    if (!match || match.ambiguous || !validWattage(match.watts)) return appliance;
    wattageDefaults.push({
      applianceIndex,
      applianceName: appliance.name,
      watts: match.watts,
      sourceProjectName: match.projectName,
      sourceProjectCreatedAt: match.projectCreatedAt
    });
    return { ...appliance, watts: match.watts };
  });
  return { draft: { ...draft, appliances }, wattageDefaults };
}

module.exports = { applyPriorSurveyWattageDefaults, normalizeApplianceKey };
