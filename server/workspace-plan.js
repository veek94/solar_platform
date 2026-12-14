'use strict';

const { PLANS } = require('../shared/utils');

function isActiveWorkspaceProject(project) {
  if (!project || typeof project !== 'object' || Array.isArray(project)) return false;
  const status = String(project.status || '').trim().toLowerCase();
  const stage = String(project.installationProgress?.stage || '').trim().toLowerCase();
  return !['commissioned', 'completed', 'closed', 'cancelled', 'canceled'].includes(status) && stage !== 'completed';
}

function activeProjectKeys(projects) {
  return (Array.isArray(projects) ? projects : [])
    .map((project, index) => ({ project, index }))
    .filter(({ project }) => isActiveWorkspaceProject(project))
    .map(({ project, index }) => typeof project.id === 'string' && project.id.trim()
      ? `id:${project.id}`
      : `missing-id:${index}`);
}

function checkWorkspaceProjectLimit(planValue, currentProjects, nextProjects, pricing = {}) {
  const currentKeys = activeProjectKeys(currentProjects);
  const nextKeys = activeProjectKeys(nextProjects);
  const remaining = new Map();
  for (const key of currentKeys) remaining.set(key, (remaining.get(key) || 0) + 1);

  let retainedCount = 0;
  let addedCount = 0;
  for (const key of nextKeys) {
    const available = remaining.get(key) || 0;
    if (available > 0) {
      remaining.set(key, available - 1);
      retainedCount++;
    } else {
      addedCount++;
    }
  }

  const plan = typeof planValue === 'string' && planValue ? planValue : 'free';
  const definition = PLANS[plan];
  if (!definition) {
    if (!addedCount) {
      return {
        allowed: true,
        plan,
        planAvailable: false,
        activeProjectCount: nextKeys.length,
        maxActiveProjects: null
      };
    }
    return { allowed: false, code: 'plan_unavailable', plan, planAvailable: false, activeProjectCount: nextKeys.length, maxActiveProjects: null };
  }
  const maxActiveProjects = plan === 'free' && Number.isSafeInteger(pricing.free_max_active_projects)
    ? pricing.free_max_active_projects
    : definition.maxActiveProjects;
  if (!addedCount) {
    return {
      allowed: true,
      plan,
      planAvailable: true,
      activeProjectCount: nextKeys.length,
      maxActiveProjects: Number.isFinite(maxActiveProjects) ? maxActiveProjects : null
    };
  }

  let activeCount = retainedCount;
  for (let index = 0; index < addedCount; index++) {
    if (activeCount >= maxActiveProjects) {
      return {
        allowed: false,
        code: 'plan_limit',
        plan,
        planAvailable: true,
        activeProjectCount: nextKeys.length,
        maxActiveProjects
      };
    }
    activeCount++;
  }

  return {
    allowed: true,
    plan,
    planAvailable: true,
    activeProjectCount: nextKeys.length,
    maxActiveProjects: Number.isFinite(maxActiveProjects) ? maxActiveProjects : null
  };
}

module.exports = { isActiveWorkspaceProject, activeProjectKeys, checkWorkspaceProjectLimit };
