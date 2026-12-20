'use strict';

function completedProjectCount(installer) {
  const projects = Array.isArray(installer?.workspace?.projects) ? installer.workspace.projects : [];
  const ids = new Set();
  let count = 0;
  for (const project of projects) {
    if (!project || typeof project !== 'object') continue;
    const status = String(project.status || '').trim().toLowerCase();
    const stage = String(project.installationProgress?.stage || '').trim().toLowerCase();
    if (status !== 'completed' && status !== 'commissioned' && stage !== 'completed') continue;
    const id = String(project.id || '');
    if (id && ids.has(id)) continue;
    if (id) ids.add(id);
    count++;
  }
  return count;
}

function installerVerificationEvidence(installer) {
  const profile = installer?.businessProfile || {};
  const email = String(installer?.email || '').trim().toLowerCase();
  const phone = String(profile.phone || '').trim();
  const emailContact = installer?.contactVerification?.email;
  const phoneContact = installer?.contactVerification?.phone;
  const emailVerified = emailContact?.address?.trim?.().toLowerCase() === email
    && typeof emailContact?.verifiedAt === 'string' && Number.isFinite(Date.parse(emailContact.verifiedAt));
  const phoneVerified = phoneContact?.number === phone
    && typeof phoneContact?.verifiedAt === 'string' && Number.isFinite(Date.parse(phoneContact.verifiedAt));
  const registrationNumber = String(installer?.registrationNumber || profile.registrationNumber || '').trim();
  const completedJobs = completedProjectCount(installer);
  return { registrationNumber, emailVerified, phoneVerified, completedJobs };
}

function isVerifiedInstaller(installer) {
  const evidence = installerVerificationEvidence(installer);
  return Boolean(evidence.registrationNumber && evidence.emailVerified && evidence.phoneVerified && evidence.completedJobs >= 1);
}

function refreshVerifiedInstallerAt(installer, now = new Date().toISOString()) {
  const shouldBeVerified = isVerifiedInstaller(installer);
  const current = typeof installer?.verifiedAt === 'string' && Number.isFinite(Date.parse(installer.verifiedAt))
    ? installer.verifiedAt : null;
  const next = shouldBeVerified ? (current || now) : null;
  if ((installer?.verifiedAt || null) === next) return false;
  installer.verifiedAt = next;
  return true;
}

function refreshVerifiedInstallers(installers, now = new Date().toISOString()) {
  if (!Array.isArray(installers)) return 0;
  let changed = 0;
  for (const installer of installers) if (installer && refreshVerifiedInstallerAt(installer, now)) changed++;
  return changed;
}

module.exports = {
  completedProjectCount,
  installerVerificationEvidence,
  isVerifiedInstaller,
  refreshVerifiedInstallerAt,
  refreshVerifiedInstallers
};
