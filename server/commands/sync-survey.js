'use strict';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const PROJECT_ID = /^[A-Za-z0-9][A-Za-z0-9._:-]{0,119}$/;

function commandError(status, code, message) {
  const error = new Error(message);
  error.status = status;
  error.code = code;
  return error;
}

function finishCommand(data, item, installerId, status, details) {
  const response = structuredClone(details);
  data.commandLog.push({ clientId: item.clientId, installerId, type: item.type, status, response, createdAt: new Date().toISOString() });
  return { status, ...details };
}

function replayCommand(prior) {
  return { status: prior.status === 'applied' || prior.status === 'duplicate' ? 'duplicate' : prior.status, ...(prior.response || {}) };
}

function validateSurveyCreate(item) {
  if (!item || typeof item !== 'object' || Array.isArray(item)) throw commandError(400, 'invalid_command', 'A survey sync command is required.');
  const allowed = new Set(['clientId', 'type', 'payload', 'baseVersion', 'createdAt']);
  if (Object.keys(item).some(key => !allowed.has(key))) throw commandError(400, 'unsupported_fields', 'The survey sync command contains unsupported fields.');
  if (item.type !== 'survey.create') throw commandError(400, 'unsupported_command', 'Only survey creation can be synced offline.');
  if (typeof item.clientId !== 'string' || !UUID.test(item.clientId)) throw commandError(400, 'invalid_idempotency_key', 'A UUID clientId is required.');
  if (!Number.isSafeInteger(item.baseVersion) || item.baseVersion < 1) throw commandError(400, 'invalid_base_version', 'The survey base version is invalid.');
  if (typeof item.createdAt !== 'string' || !Number.isFinite(Date.parse(item.createdAt))) throw commandError(400, 'invalid_created_at', 'The survey creation time is invalid.');
  if (!item.payload || typeof item.payload !== 'object' || Array.isArray(item.payload) || Object.keys(item.payload).some(key => !['project', 'photoCount', 'journalEntryId'].includes(key))) {
    throw commandError(400, 'invalid_payload', 'The survey payload is invalid.');
  }
  const photoCount = item.payload.photoCount === undefined ? 0 : item.payload.photoCount;
  if (!Number.isInteger(photoCount) || photoCount < 0 || photoCount > 3) throw commandError(400, 'invalid_photo_count', 'A site survey can include up to three photos.');
  if (photoCount > 0 && (typeof item.payload.journalEntryId !== 'string' || !UUID.test(item.payload.journalEntryId))) throw commandError(400, 'invalid_journal_entry', 'A survey photo entry ID is invalid.');
  const project = item.payload.project;
  if (!project || typeof project !== 'object' || Array.isArray(project)) throw commandError(400, 'invalid_project', 'The survey project is missing.');
  if (typeof project.id !== 'string' || !PROJECT_ID.test(project.id)) throw commandError(400, 'invalid_project_id', 'The survey project identifier is invalid.');
  if (typeof project.name !== 'string' || !project.name.trim() || project.name.trim().length > 160) throw commandError(400, 'invalid_project_name', 'Enter a project name between 1 and 160 characters.');
  if (typeof project.customer !== 'string' || !project.customer.trim() || project.customer.trim().length > 120) throw commandError(400, 'invalid_customer_name', 'Enter a customer name between 1 and 120 characters.');
  if (typeof project.phone !== 'string' || project.phone.length > 40 || /[\u0000-\u001f]/.test(project.phone)) throw commandError(400, 'invalid_customer_phone', 'The customer phone number is invalid.');
  if (typeof project.address !== 'string' || !project.address.trim() || project.address.length > 240) throw commandError(400, 'invalid_project_address', 'Enter an installation address of at most 240 characters.');
  if (typeof project.city !== 'string' || !project.city.trim() || project.city.length > 100) throw commandError(400, 'invalid_project_city', 'Enter a project city of at most 100 characters.');
  if (typeof project.state !== 'string' || !project.state.trim() || project.state.length > 80) throw commandError(400, 'invalid_project_state', 'Choose a project state.');
  if (!Number.isFinite(project.psh) || project.psh < 1 || project.psh > 8) throw commandError(400, 'invalid_psh', 'Peak sun hours must be between 1 and 8.');
  if (!Array.isArray(project.items) || project.items.length > 250) throw commandError(400, 'invalid_quote_items', 'The draft quotation contains too many items.');
  if (project.surveyMode === 'aggregate') {
    if (!project.aggregateLoad || typeof project.aggregateLoad !== 'object' || Array.isArray(project.aggregateLoad)) throw commandError(400, 'invalid_aggregate_survey', 'Aggregate survey details are missing.');
  } else if (!Array.isArray(project.appliances) || !project.appliances.length || project.appliances.length > 250) {
    throw commandError(400, 'invalid_appliance_survey', 'Add between 1 and 250 appliances to the survey.');
  }
  if (Buffer.byteLength(JSON.stringify(project)) > 500_000) throw commandError(413, 'survey_too_large', 'This survey is too large to sync.');
  return { project, photoCount, journalEntryId: item.payload.journalEntryId || null };
}

async function applySurveyCreate(item, {
  installerId, updateStore, loadPricingConfig, safeWorkspace, recalculateWorkspaceDesigns,
  checkWorkspaceProjectLimit, effectivePlan, appendPlatformEvent
}) {
  const { project, photoCount, journalEntryId } = validateSurveyCreate(item);
  const pricing = await loadPricingConfig();
  const result = await updateStore(data => {
    data.commandLog = Array.isArray(data.commandLog) ? data.commandLog : [];
    const prior = data.commandLog.find(entry => entry?.clientId === item.clientId);
    if (prior) {
      if (prior.installerId !== installerId || prior.type !== item.type) return { status: 'rejected', code: 'idempotency_conflict', error: 'This clientId is already assigned to another command.' };
      return replayCommand(prior);
    }

    const target = data.installers.find(entry => entry.id === installerId);
    if (!target) return finishCommand(data, item, installerId, 'rejected', { code: 'account_not_found', error: 'Installer account not found.' });
    if (target.version !== item.baseVersion) {
      return finishCommand(data, item, installerId, 'conflict', {
        version: target.version, serverCopy: target.workspace.projects.find(entry => entry?.id === project.id) || null
      });
    }
    const existing = target.workspace.projects.find(entry => entry?.id === project.id);
    if (existing) return finishCommand(data, item, installerId, 'conflict', { version: target.version, serverCopy: existing });

    const plan = effectivePlan(target.plan || 'free', target.paidThrough);
    const candidateProject = {
      ...project,
      offlineSync: {
        status: photoCount ? 'syncing' : 'synced',
        uploadedPhotos: 0,
        totalPhotos: photoCount,
        updatedAt: new Date().toISOString()
      }
    };
    const candidate = { ...target.workspace, projects: [candidateProject, ...target.workspace.projects] };
    if (!safeWorkspace(candidate)) return finishCommand(data, item, installerId, 'rejected', { code: 'invalid_workspace', error: 'The survey contains invalid or oversized workspace data.' });
    let authoritative;
    try { authoritative = recalculateWorkspaceDesigns(candidate); }
    catch (error) { return finishCommand(data, item, installerId, 'rejected', { code: 'invalid_survey', error: String(error.message || 'Survey sizing inputs are invalid.').slice(0, 240) }); }
    const quota = checkWorkspaceProjectLimit(plan, target.workspace.projects, authoritative.projects, pricing);
    if (!quota.allowed) return finishCommand(data, item, installerId, 'rejected', { code: quota.code || 'plan_limit', error: `Your ${plan} plan allows up to ${quota.maxActiveProjects} active projects. Complete or close a project before creating another.` });

    target.workspace = authoritative;
    target.version++;
    appendPlatformEvent(data, 'project_created', new Date().toISOString(), { installerId: target.id, projectId: project.id, unique: true });
    const syncedProject = target.workspace.projects.find(entry => entry.id === project.id);
    const response = {
      version: target.version,
      project: syncedProject,
      projectQuota: {
        active: quota.activeProjectCount,
        limit: quota.maxActiveProjects,
        available: quota.planAvailable
      }
    };
    return finishCommand(data, item, installerId, 'applied', response);
  });
  return result;
}

function validateSurveyPhoto(item) {
  if (!item || typeof item !== 'object' || Array.isArray(item)) throw commandError(400, 'invalid_command', 'A survey photo sync command is required.');
  const allowed = new Set(['clientId', 'type', 'payload', 'baseVersion', 'createdAt']);
  if (Object.keys(item).some(key => !allowed.has(key))) throw commandError(400, 'unsupported_fields', 'The survey photo command contains unsupported fields.');
  if (item.type !== 'survey.photo' || typeof item.clientId !== 'string' || !UUID.test(item.clientId)) throw commandError(400, 'invalid_idempotency_key', 'A UUID clientId and survey.photo type are required.');
  if (!Number.isSafeInteger(item.baseVersion) || item.baseVersion < 1) throw commandError(400, 'invalid_base_version', 'The survey photo base version is invalid.');
  if (typeof item.createdAt !== 'string' || !Number.isFinite(Date.parse(item.createdAt))) throw commandError(400, 'invalid_created_at', 'The survey photo creation time is invalid.');
  const payload = item.payload;
  if (!payload || typeof payload !== 'object' || Array.isArray(payload)) throw commandError(400, 'invalid_payload', 'The survey photo payload is invalid.');
  const fields = new Set(['projectId', 'photoId', 'journalEntryId', 'name', 'contentType', 'data']);
  if (Object.keys(payload).some(key => !fields.has(key)) || Object.keys(payload).length !== fields.size) throw commandError(400, 'unsupported_fields', 'The survey photo payload is incomplete or contains unsupported fields.');
  if (typeof payload.projectId !== 'string' || !PROJECT_ID.test(payload.projectId)) throw commandError(400, 'invalid_project_id', 'The survey photo project ID is invalid.');
  if (typeof payload.photoId !== 'string' || !UUID.test(payload.photoId) || typeof payload.journalEntryId !== 'string' || !UUID.test(payload.journalEntryId)) throw commandError(400, 'invalid_photo_id', 'The survey photo identifier is invalid.');
  const name = typeof payload.name === 'string' ? payload.name.replace(/[\r\n\u0000-\u001f]/g, '').trim().slice(0, 120) : '';
  const contentType = String(payload.contentType || '').toLowerCase();
  const encoded = String(payload.data || '');
  if (!name || contentType !== 'image/jpeg' || encoded.length < 8 || encoded.length > 2_800_000 || encoded.length % 4 !== 0 || !/^(?:[A-Za-z0-9+/]{4})*(?:[A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=)?$/.test(encoded)) {
    throw commandError(400, 'invalid_photo', 'The survey photo is invalid or larger than 2 MB.');
  }
  const bytes = Buffer.from(encoded, 'base64');
  if (bytes.length < 3 || bytes.length > 2 * 1024 * 1024 || bytes.toString('base64') !== encoded || bytes[0] !== 0xff || bytes[1] !== 0xd8 || bytes[2] !== 0xff) {
    throw commandError(400, 'invalid_photo', 'The survey photo contents are invalid or larger than 2 MB.');
  }
  return { ...payload, name, contentType, bytes };
}

async function applySurveyPhoto(item, {
  installerId, updateStore, saveProjectMedia, deleteProjectMedia, validateSurveyPhotoRecord, readStore
}) {
  const photo = validateSurveyPhoto(item);
  const snapshot = await readStore();
  const prior = snapshot.commandLog?.find(entry => entry?.clientId === item.clientId);
  if (prior) {
    if (prior.installerId !== installerId || prior.type !== item.type) return { status: 'rejected', code: 'idempotency_conflict', error: 'This clientId is already assigned to another command.' };
    return replayCommand(prior);
  }
  const validatedRecord = validateSurveyPhotoRecord({ name: photo.name, contentType: photo.contentType, data: photo.data });
  if (validatedRecord.error) throw commandError(400, 'invalid_photo', validatedRecord.error);
  const mediaWrite = await saveProjectMedia(installerId, photo.projectId, photo.photoId, validatedRecord);
  let result;
  try { result = await updateStore(data => {
    data.commandLog = Array.isArray(data.commandLog) ? data.commandLog : [];
    const existingCommand = data.commandLog.find(entry => entry?.clientId === item.clientId);
    if (existingCommand) {
      if (existingCommand.installerId !== installerId || existingCommand.type !== item.type) return { status: 'rejected', code: 'idempotency_conflict', error: 'This clientId is already assigned to another command.' };
      return replayCommand(existingCommand);
    }
    const target = data.installers.find(entry => entry.id === installerId);
    if (!target) return finishCommand(data, item, installerId, 'rejected', { code: 'account_not_found', error: 'Installer account not found.' });
    if (target.version !== item.baseVersion) return finishCommand(data, item, installerId, 'conflict', { version: target.version, serverCopy: target.workspace.projects.find(entry => entry?.id === photo.projectId) || null });
    const project = target.workspace.projects.find(entry => entry?.id === photo.projectId);
    if (!project) return finishCommand(data, item, installerId, 'conflict', { version: target.version, serverCopy: null });
    if (project.offlineSync?.status !== 'syncing' || project.offlineSync.totalPhotos < 1 || project.offlineSync.uploadedPhotos >= project.offlineSync.totalPhotos) {
      return finishCommand(data, item, installerId, 'rejected', { code: 'unexpected_photo', error: 'This project is not waiting for survey photos.' });
    }
    const journal = Array.isArray(project.journal) ? project.journal : (project.journal = []);
    let entry = journal.find(record => record.id === photo.journalEntryId);
    if (!entry) {
      if (journal.length >= 100) return finishCommand(data, item, installerId, 'rejected', { code: 'journal_limit', error: 'This project journal has reached its entry limit.' });
      entry = { id: photo.journalEntryId, stage: 'survey', note: 'Site survey', createdAt: item.createdAt, includeInPortfolio: false, photos: [] };
      journal.push(entry);
    }
    if (entry.stage !== 'survey' || !Array.isArray(entry.photos)) return finishCommand(data, item, installerId, 'rejected', { code: 'journal_entry_conflict', error: 'The survey photo entry conflicts with existing project data.' });
    if (entry.photos.some(record => record.id === photo.photoId)) return finishCommand(data, item, installerId, 'duplicate', { version: target.version, project });
    if (entry.photos.length >= 3) return finishCommand(data, item, installerId, 'rejected', { code: 'photo_limit', error: 'A site survey can include up to three photos.' });
    entry.photos.push({ id: photo.photoId, name: photo.name, contentType: photo.contentType });
    project.offlineSync.uploadedPhotos++;
    project.offlineSync.status = project.offlineSync.uploadedPhotos >= project.offlineSync.totalPhotos ? 'synced' : 'syncing';
    project.offlineSync.updatedAt = new Date().toISOString();
    target.version++;
    const response = { version: target.version, project };
    return finishCommand(data, item, installerId, 'applied', response);
  }); } catch (error) {
    if (mediaWrite?.created) await deleteProjectMedia(installerId, photo.projectId, photo.photoId).catch(() => {});
    throw error;
  }
  if (mediaWrite?.created && (result.status === 'conflict' || result.status === 'rejected')) await deleteProjectMedia(installerId, photo.projectId, photo.photoId);
  return result;
}

module.exports = { applySurveyCreate, applySurveyPhoto, validateSurveyCreate, validateSurveyPhoto };
