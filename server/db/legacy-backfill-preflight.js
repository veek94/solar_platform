'use strict';

const { storedPasswordKdf } = require('../security');
const { verifyLegacyKycDocuments, readInPersonIdentityReview } = require('./legacy-installer-state');

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const PASSWORD_SALT = /^[a-f0-9]{32}$/i;
const PASSWORD_HASH = /^[a-f0-9]{128}$/i;
const CATALOG_KIND = new Map([
  ['inverter', 'inverter'], ['battery', 'battery'], ['solar panel', 'panel'], ['panel', 'panel'],
  ['mounting hardware', 'mounting'], ['mounting', 'mounting'], ['cable', 'cable'],
  ['breaker', 'protection'], ['protection', 'protection'], ['accessory', 'accessory'],
  ['accessories', 'accessory'], ['labour', 'labour'], ['labor', 'labour'],
  ['installation', 'labour'], ['workmanship', 'labour'], ['logistics', 'labour']
]);
const PROJECT_STATUS = new Map([
  ['survey', 'survey'], ['new', 'survey'],
  ['quote ready', 'quoted'], ['awaiting acceptance', 'quoted'], ['awaiting installer review', 'quoted'],
  ['quoted', 'quoted'], ['quote sent', 'quoted'],
  ['customer accepted', 'accepted'], ['quote accepted', 'accepted'], ['accepted', 'accepted'],
  ['invoice issued', 'accepted'], ['awaiting payment', 'accepted'], ['payment confirmed', 'accepted'],
  ['preparing equipment', 'installing'], ['installation scheduled', 'installing'],
  ['in progress', 'installing'], ['installation in progress', 'installing'], ['testing & handover', 'installing'],
  ['completed', 'commissioned'], ['commissioned', 'commissioned'], ['closed', 'closed']
]);
const INVOICE_STATUS = new Map([
  ['draft', 'draft'], ['unpaid', 'issued'], ['issued', 'issued'], ['part paid', 'partial'],
  ['partial', 'partial'], ['paid', 'paid'], ['overdue', 'issued'], ['revised', 'void'], ['void', 'void'], ['cancelled', 'void']
]);

function isRecord(value) { return !!value && typeof value === 'object' && !Array.isArray(value); }
function moneyKobo(value) {
  const amount = Number(value);
  if (!Number.isFinite(amount) || amount < 0 || amount > Number.MAX_SAFE_INTEGER / 100) return null;
  const kobo = Math.round(amount * 100);
  return Number.isSafeInteger(kobo) ? kobo : null;
}
function validEmail(value) { return typeof value === 'string' && value.length <= 254 && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value); }
function validIsoDate(value) {
  return typeof value === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(value)
    && Number.isFinite(Date.parse(`${value}T00:00:00.000Z`))
    && new Date(`${value}T00:00:00.000Z`).toISOString().slice(0, 10) === value;
}
function validIsoTimestamp(value) {
  return typeof value === 'string'
    && /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,9})?(?:Z|[+-]\d{2}:\d{2})$/i.test(value)
    && validIsoDate(value.slice(0, 10))
    && Number.isFinite(Date.parse(value));
}
function validLegacyTimestamp(value) { return validIsoDate(value) || validIsoTimestamp(value); }
function validStoredTimestamp(value) {
  if (typeof value === 'number' && Number.isFinite(value)) return Number.isFinite(new Date(value).getTime());
  return validIsoTimestamp(value);
}
function validOptionalText(value, maxLength) {
  return value == null || value === ''
    || (typeof value === 'string' && value.length <= maxLength && !/[\u0000-\u001f]/.test(value));
}
function validEncryptedKycDocument(document) {
  if (!isRecord(document) || !['front', 'back'].includes(document.slot)
    || typeof document.name !== 'string' || !document.name.trim() || document.name.length > 100
    || !['application/pdf', 'image/jpeg', 'image/png'].includes(document.contentType)
    || !isRecord(document.encrypted)) return false;
  const { iv, tag, data } = document.encrypted;
  if (typeof iv !== 'string' || !/^[A-Za-z0-9+/]{16}$/.test(iv)
    || typeof tag !== 'string' || !/^[A-Za-z0-9+/]{22}==$/.test(tag)
    || typeof data !== 'string' || !data.length || data.length > 5_600_000 || data.length % 4 !== 0
    || !/^(?:[A-Za-z0-9+/]{4})*(?:[A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=)?$/.test(data)) return false;
  return Buffer.from(iv, 'base64').length === 12
    && Buffer.from(tag, 'base64').length === 16
    && Buffer.from(data, 'base64').toString('base64') === data;
}
function jsonWithinLimit(value, maxBytes) {
  try { const encoded = JSON.stringify(value); return encoded !== undefined && Buffer.byteLength(encoded) <= maxBytes; }
  catch { return false; }
}

/**
 * Read-only validation for a legacy workspace snapshot before relational backfill.
 * Findings deliberately contain entity names and row numbers only; never PII or source values.
 */
function analyzeLegacyBackfill(store, { availableMediaIds, mediaInPostgres = false, trustMediaInPostgres = false, dataEncryptionKey = '', now = Date.now() } = {}) {
  const blockers = [];
  const counts = { installers: 0, accountStates: 0, identitySubmissions: 0, sessions: 0, projects: 0, appliances: 0, catalogItems: 0, priceHistory: 0, quotes: 0, quoteVersions: 0, quoteLines: 0, invoices: 0, invoiceLines: 0, payments: 0, messages: 0, notices: 0, customerLinks: 0, designs: 0, journalEntries: 0, photos: 0 };
  let currentInstallerRow = 0;
  const add = (entity, row, code) => blockers.push({ entity, row, code, ...(currentInstallerRow ? { installerRow: currentInstallerRow } : {}) });
  if (!isRecord(store) || !Array.isArray(store.installers)) {
    return { readyForMapping: false, counts, blockers: [{ entity: 'workspace', row: 0, code: 'invalid_store' }] };
  }

  counts.installers = store.installers.length;
  const emailKeys = new Set();
  const installerIds = new Set();
  const installerRows = new Map();
  store.installers.forEach((installer, installerIndex) => {
    const installerRow = installerIndex + 1;
    currentInstallerRow = installerRow;
    if (!isRecord(installer)) { add('installer', installerRow, 'invalid_record'); return; }
    if (!UUID.test(String(installer.id || ''))) add('installer', installerRow, 'invalid_id');
    else if (installerIds.has(installer.id.toLowerCase())) add('installer', installerRow, 'duplicate_id');
    else {
      installerIds.add(installer.id.toLowerCase());
      installerRows.set(installer.id.toLowerCase(), installerRow);
    }
    if (!validEmail(installer.email)) add('installer', installerRow, 'invalid_email');
    else {
      const email = installer.email.trim().toLowerCase();
      if (emailKeys.has(email)) add('installer', installerRow, 'duplicate_email');
      emailKeys.add(email);
    }
    if (!PASSWORD_SALT.test(String(installer.salt || '')) || !PASSWORD_HASH.test(String(installer.passwordHash || '')) || !storedPasswordKdf(installer)) {
      add('installer', installerRow, 'invalid_password_credential');
    }
    counts.accountStates += 1;
    if (!validStoredTimestamp(installer.createdAt)) add('installer', installerRow, installer.createdAt == null ? 'missing_created_at' : 'invalid_created_at');
    if (installer.plan != null && !['free', 'pro', 'founding'].includes(installer.plan)) add('installer', installerRow, 'invalid_plan');
    if (installer.planStartedAt != null && !validStoredTimestamp(installer.planStartedAt)) add('installer', installerRow, 'invalid_plan_start');
    if (installer.paidThrough != null && !validIsoDate(installer.paidThrough)) add('installer', installerRow, 'invalid_paid_through');
    if (installer.foundingPriceUntil != null && !validIsoDate(installer.foundingPriceUntil)) add('installer', installerRow, 'invalid_founding_price_expiry');
    const foundingPrice = installer.foundingPriceKobo == null || installer.foundingPriceKobo === '' ? null : Number(installer.foundingPriceKobo);
    if (foundingPrice !== null && (!Number.isSafeInteger(foundingPrice) || foundingPrice < 1)) add('installer', installerRow, 'invalid_founding_price');
    if ((foundingPrice === null) !== (installer.foundingPriceUntil == null)) add('installer', installerRow, 'incomplete_founding_price');
    if (installer.version != null && (!Number.isInteger(Number(installer.version)) || Number(installer.version) < 1 || Number(installer.version) > 2_147_483_647)) add('installer', installerRow, 'invalid_version');
    if (installer.firstQuoteReachedCustomerAt != null && !validStoredTimestamp(installer.firstQuoteReachedCustomerAt)) add('installer', installerRow, 'invalid_first_quote_timestamp');
    if (installer.rates != null && (!isRecord(installer.rates) || !jsonWithinLimit(installer.rates, 100_000))) add('installer', installerRow, 'invalid_rates');
    if (installer.marginFloor != null && (!Number.isFinite(Number(installer.marginFloor)) || Number(installer.marginFloor) < 0 || Number(installer.marginFloor) > 1)) add('installer', installerRow, 'invalid_margin_floor');
    for (const [field, code] of [['passwordReset', 'invalid_password_reset'], ['contactVerificationChallenges', 'invalid_contact_challenges'], ['whatsappAiConsent', 'invalid_whatsapp_consent']]) {
      const value = installer[field];
      if (value == null) continue;
      if (field === 'passwordReset') {
        if (!isRecord(value) || !/^[a-f0-9]{64}$/i.test(String(value.hash || '')) || !validStoredTimestamp(value.expiresAt)) add('installer', installerRow, code);
      } else if (!isRecord(value) || !jsonWithinLimit(value, 1_000_000)) add('installer', installerRow, code);
    }
    if (installer.whatsappInbox != null && (!Array.isArray(installer.whatsappInbox) || installer.whatsappInbox.length > 100 || !jsonWithinLimit(installer.whatsappInbox, 1_000_000))) add('installer', installerRow, 'invalid_whatsapp_inbox');
    if (installer.kyc != null) {
      counts.identitySubmissions += 1;
      const submission = installer.kyc;
      if (submission?.method === 'in-person') {
        try { readInPersonIdentityReview(submission); }
        catch { add('identity_submission', 1, 'invalid_in_person_review'); }
      } else if (!isRecord(submission) || !['Pending verification', 'Verified', 'Needs changes'].includes(submission.status)
        || typeof submission.documentType !== 'string' || !submission.documentType.trim() || submission.documentType.length > 80
        || !validIsoTimestamp(submission.submittedAt)
        || (submission.expiresAt != null && !validIsoTimestamp(submission.expiresAt))
        || (submission.reviewedAt != null && !validIsoTimestamp(submission.reviewedAt))
        || (submission.status === 'Verified' && (!validIsoTimestamp(submission.reviewedAt) || typeof submission.reviewedBy !== 'string' || !submission.reviewedBy.trim()))
        || (submission.reviewNote != null && (typeof submission.reviewNote !== 'string' || submission.reviewNote.length > 500))
        || (submission.reviewedBy != null && (typeof submission.reviewedBy !== 'string' || submission.reviewedBy.length > 254))
        || !Array.isArray(submission.documents) || !submission.documents.length || submission.documents.length > 2) add('identity_submission', 1, 'invalid_identity_submission');
      else {
        const slots = new Set();
        for (const document of submission.documents) {
          if (!validEncryptedKycDocument(document) || slots.has(document.slot)) add('identity_submission', 1, 'invalid_identity_document');
          else slots.add(document.slot);
        }
        if (!slots.has('front')) add('identity_submission', 1, 'missing_front_document');
        if (submission.documents.every(validEncryptedKycDocument) && slots.size === submission.documents.length && slots.has('front')) {
          if (!dataEncryptionKey) add('identity_submission', 1, 'identity_document_key_required');
          else {
            try { verifyLegacyKycDocuments(installer.id, submission.documents, dataEncryptionKey); }
            catch { add('identity_submission', 1, 'identity_document_verification_failed'); }
          }
        }
      }
    }
    if (typeof installer.name !== 'string' || !installer.name.trim() || installer.name.trim().length > 100) add('installer', installerRow, 'invalid_installer_name');
    const businessName = String(installer.businessProfile?.businessName || installer.name || '').trim();
    if (!businessName || businessName.length > 120) add('installer', installerRow, 'missing_business_name');
    const businessPhone = String(installer.businessProfile?.phone || '').trim();
    const businessAddress = String(installer.businessProfile?.address || '').trim();
    const serviceArea = String(installer.businessProfile?.serviceArea || '').trim();
    if (businessPhone.length > 40) add('installer', installerRow, 'invalid_business_phone');
    if (businessAddress.length > 200) add('installer', installerRow, 'invalid_business_address');
    if (serviceArea.length > 300) add('installer', installerRow, 'invalid_service_area');
    if (installer.dataUseConsent === true && !validIsoTimestamp(installer.dataUseConsentAt)) add('installer', installerRow, 'invalid_data_use_consent_date');
    const emailVerification = installer.contactVerification?.email;
    if (emailVerification?.verifiedAt && emailVerification.address !== installer.email) add('installer', installerRow, 'email_verification_target_mismatch');
    else if (emailVerification?.verifiedAt && !validIsoTimestamp(emailVerification.verifiedAt)) add('installer', installerRow, 'invalid_email_verification_date');
    const phoneVerification = installer.contactVerification?.phone;
    if (phoneVerification?.verifiedAt && phoneVerification.number !== installer.businessProfile?.phone) add('installer', installerRow, 'phone_verification_target_mismatch');
    else if (phoneVerification?.verifiedAt && !validIsoTimestamp(phoneVerification.verifiedAt)) add('installer', installerRow, 'invalid_phone_verification_date');
    const workspace = installer.workspace;
    if (!isRecord(workspace) || !Array.isArray(workspace.projects) || !Array.isArray(workspace.catalog) || !Array.isArray(workspace.invoices)) {
      add('installer', installerRow, 'invalid_workspace_shape');
      return;
    }

    const projectIds = new Set();
    const catalogIds = new Set();
    const catalogIdsSeen = new Set();
    workspace.catalog.forEach(item => {
      if (isRecord(item) && typeof item.id === 'string' && item.id.trim() && item.id.length <= 200) catalogIds.add(item.id);
    });
    if (installer.priceHistory != null && !Array.isArray(installer.priceHistory)) add('price_history', 0, 'invalid_price_history');
    else {
      const productsById = new Map(workspace.catalog.filter(isRecord).map(item => [String(item.id || ''), item]));
      (installer.priceHistory || []).forEach((entry, index) => {
        const row = index + 1;
        const item = isRecord(entry) ? productsById.get(String(entry.catalogItemId || '')) : null;
        const itemKey = item ? [item.brand, item.name].filter(value => typeof value === 'string' && value.trim())
          .join(' ').normalize('NFKC').trim().replace(/\s+/g, ' ').toLocaleLowerCase('en') : '';
        const entryKey = typeof entry?.productKey === 'string'
          ? entry.productKey.normalize('NFKC').trim().replace(/\s+/g, ' ').toLocaleLowerCase('en') : '';
        const validKobo = value => Number.isSafeInteger(value) && value >= 0;
        if (!isRecord(entry) || (item ? (!itemKey || entryKey !== itemKey) : !entryKey)
          || !/^[A-Z0-9_-]{1,40}$/.test(String(entry.region || ''))
          || !['installer', 'distributor_import', 'supplier_import'].includes(entry.source)
          || !validKobo(entry.costKobo) || !validKobo(entry.priceKobo)
          || !validIsoDate(entry.validFrom) || !validIsoTimestamp(entry.recordedAt)) {
          add('price_history', row, 'invalid_price_history_row');
        } else counts.priceHistory += 1;
      });
    }
    counts.projects += workspace.projects.length;
    counts.catalogItems += workspace.catalog.length;
    counts.invoices += workspace.invoices.length;
    workspace.projects.forEach((project, projectIndex) => {
      const row = projectIndex + 1;
      if (!isRecord(project)) { add('project', row, 'invalid_record'); return; }
      if (typeof project.id !== 'string' || !project.id.trim() || project.id.length > 200) add('project', row, 'invalid_legacy_id');
      else if (projectIds.has(project.id)) add('project', row, 'duplicate_legacy_id');
      else projectIds.add(project.id);
      if (typeof project.name !== 'string' || !project.name.trim() || project.name.trim().length > 160) add('project', row, 'invalid_title');
      if (typeof project.customer !== 'string' || !project.customer.trim() || project.customer.trim().length > 160) add('project', row, 'invalid_customer_name');
      if (!PROJECT_STATUS.has(String(project.status || '').trim().toLowerCase())) add('project', row, 'unmapped_status');
      if (!validOptionalText(project.customerId, 200)) add('project', row, 'invalid_customer_id');
      if (!validOptionalText(project.phone, 40) || !validOptionalText(project.email, 254) || !validOptionalText(project.address, 240)) add('customer', row, 'invalid_contact');
      else if (typeof project.email === 'string' && project.email.trim() && !validEmail(project.email.trim())) add('customer', row, 'invalid_email');
      if (!validOptionalText(project.city, 100) || !validOptionalText(project.state, 80) || !validOptionalText(project.type, 80)) add('project', row, 'invalid_location_or_type');
      if (project.surveyMode != null && !['aggregate', 'appliances', 'detailed'].includes(project.surveyMode)) add('project', row, 'invalid_survey_mode');
      const createdAt = project.createdAt || project.created;
      if (createdAt && !validLegacyTimestamp(createdAt)) add('project', row, 'invalid_created_at');
      if (project.updatedAt && !validIsoTimestamp(project.updatedAt)) add('project', row, 'invalid_updated_at');
      if (project.quoteCreatedAt && !validLegacyTimestamp(project.quoteCreatedAt)) add('project', row, 'invalid_quote_created_at');
      if (project.quoteSentAt && !validIsoTimestamp(project.quoteSentAt)) add('project', row, 'invalid_quote_sent_at');
      if (project.quoteAcceptedAt && !validIsoTimestamp(project.quoteAcceptedAt)) add('project', row, 'invalid_quote_accepted_at');
      if (project.customerAcceptedAt && !validIsoTimestamp(project.customerAcceptedAt)) add('project', row, 'invalid_customer_accepted_at');
      const backupHours = project.backup ?? project.aggregateLoad?.backupHours;
      if (backupHours != null && (!Number.isFinite(Number(backupHours)) || Number(backupHours) < 0 || Number(backupHours) > 24)) add('project', row, 'invalid_backup_hours');
      if (project.offlineSync != null && (!isRecord(project.offlineSync) || !jsonWithinLimit(project.offlineSync, 20_000))) add('project', row, 'invalid_offline_sync_state');
      if (project.revisions != null && !Array.isArray(project.revisions)) add('quote', row, 'invalid_quote_revision_history');
      else if (Array.isArray(project.revisions)) {
        const currentRevision = Number(project.quoteRevision || project.revisions.length + 1);
        const seenRevisions = new Set();
        if (!Number.isInteger(currentRevision) || currentRevision !== project.revisions.length + 1) add('quote', row, 'incomplete_quote_revision_history');
        project.revisions.forEach((revision, revisionIndex) => {
          const version = Number(revision?.revision);
          if (!isRecord(revision) || !Number.isInteger(version) || version < 1 || version >= currentRevision || seenRevisions.has(version)
            || !Array.isArray(revision.items) || revision.items.length > 32768
            || (revision.savedAt != null && !validLegacyTimestamp(revision.savedAt))
            || !validOptionalText(revision.reason, 500)) {
            add('quote', revisionIndex + 1, 'invalid_quote_revision');
            return;
          }
          seenRevisions.add(version);
          let revisionTotal = 0;
          revision.items.forEach((line, lineIndex) => {
            validateLine(line, 'quote_line', lineIndex + 1, add);
            const price = moneyKobo(line?.price), quantity = Number(line?.qty);
            if (price !== null && Number.isFinite(quantity) && quantity > 0) revisionTotal += Math.round(price * quantity);
          });
          if (revision.total != null && moneyKobo(revision.total) !== revisionTotal) add('quote', revisionIndex + 1, 'quote_revision_total_mismatch');
        });
        for (let version = 1; version < currentRevision; version += 1) if (!seenRevisions.has(version)) add('quote', row, 'incomplete_quote_revision_history');
      }
      if (project.installationProgress != null) {
        const progress = project.installationProgress;
        if (!isRecord(progress) || !validOptionalText(progress.stage, 100) || !String(progress.stage || '').trim()
          || !validOptionalText(progress.scheduledDate, 40) || (progress.scheduledDate && !validIsoDate(progress.scheduledDate))
          || !validOptionalText(progress.note, 500) || (progress.updatedAt && !validIsoTimestamp(progress.updatedAt))) add('project', row, 'invalid_installation_progress');
      }
      if (project.customerRequest != null && (!isRecord(project.customerRequest) || !jsonWithinLimit(project.customerRequest, 100_000))) add('project', row, 'invalid_customer_request');
      if (project.designParams != null && (!isRecord(project.designParams) || !jsonWithinLimit(project.designParams, 20_000))) add('project', row, 'invalid_design_parameters');
      if (project.catalogSizingPlan != null && (!isRecord(project.catalogSizingPlan) || !jsonWithinLimit(project.catalogSizingPlan, 100_000))) add('project', row, 'invalid_catalog_sizing_plan');
      if (project.electricalReview != null && (!isRecord(project.electricalReview) || !jsonWithinLimit(project.electricalReview, 100_000))) add('project', row, 'invalid_electrical_review');
      if (project.quoteSizingWarnings != null && (!Array.isArray(project.quoteSizingWarnings) || !jsonWithinLimit(project.quoteSizingWarnings, 20_000))) add('project', row, 'invalid_quote_sizing_warnings');
      if (project.budgetOffers != null && (!Array.isArray(project.budgetOffers) || project.budgetOffers.length > 100)) add('project', row, 'invalid_budget_offers');
      else (project.budgetOffers || []).forEach((offer, offerIndex) => {
        if (!isRecord(offer) || !validOptionalText(offer.id, 200) || !validOptionalText(offer.title, 200)
          || !validOptionalText(offer.description, 1000) || moneyKobo(offer.amount) === null) add('project', offerIndex + 1, 'invalid_budget_offer');
      });
      if (project.customerAccess != null) {
        const access = project.customerAccess;
        if (!isRecord(access) || typeof access.tokenHash !== 'string' || !/^[a-f0-9]{64}$/i.test(access.tokenHash)
          || !validIsoTimestamp(access.createdAt)
          || !(access.expiresAt == null || validIsoTimestamp(access.expiresAt) || (Number.isFinite(Number(access.expiresAt)) && Number(access.expiresAt) > 0))
          || (access.revokedAt != null && !validIsoTimestamp(access.revokedAt))) add('customer_link', row, 'invalid_customer_link');
        else counts.customerLinks += 1;
      }
      if (project.customerMessages != null && !Array.isArray(project.customerMessages)) add('message', row, 'invalid_messages');
      else (project.customerMessages || []).forEach((message, messageIndex) => {
        const sender = String(message?.from || message?.sender || '').trim().toLowerCase();
        const body = message?.message ?? message?.body;
        if (!isRecord(message) || !['installer', 'customer', 'agent', 'system'].includes(sender)
          || typeof body !== 'string' || !body.trim() || body.length > 4000 || !validIsoTimestamp(message.createdAt)) add('message', messageIndex + 1, 'invalid_message');
        else counts.messages += 1;
        if (message?.invoiceId && !workspace.invoices.some(invoice => invoice?.id === message.invoiceId && invoice.projectId === project.id)) add('message', messageIndex + 1, 'missing_message_invoice');
      });
      if (project.journal != null && !Array.isArray(project.journal)) add('journal', row, 'invalid_journal');
      else (project.journal || []).forEach((entry, entryIndex) => {
        if (!isRecord(entry) || typeof entry.stage !== 'string' || !entry.stage.trim() || entry.stage.length > 100
          || typeof entry.note !== 'string' || !entry.note.trim() || entry.note.length > 1200
          || !validIsoTimestamp(entry.createdAt) || (entry.photos != null && !Array.isArray(entry.photos))) {
          add('journal', entryIndex + 1, 'invalid_journal_entry');
          return;
        }
        counts.journalEntries += 1;
        (entry.photos || []).forEach(photo => {
          if (!isRecord(photo) || typeof photo.id !== 'string' || !UUID.test(photo.id)
            || (photo.contentType != null && !['image/jpeg', 'image/png', 'image/webp'].includes(photo.contentType))) add('photo', entryIndex + 1, 'invalid_journal_photo_reference');
          else {
            counts.photos += 1;
            if (availableMediaIds instanceof Set && !availableMediaIds.has(photo.id)) add('photo', entryIndex + 1, 'journal_photo_media_missing');
            else if (!(availableMediaIds instanceof Set) && !(mediaInPostgres && trustMediaInPostgres)) add('photo', entryIndex + 1, 'journal_photo_media_source_unverified');
          }
        });
      });
      if (project.design != null) {
        if (!isRecord(project.design) || !jsonWithinLimit(project.design, 100_000)) add('design', row, 'invalid_design_snapshot');
        else counts.designs += 1;
      }
      if (project.psh != null && project.psh !== '') {
        const psh = Number(project.psh);
        if (!Number.isFinite(psh) || psh < 1 || psh > 8) add('project', row, 'invalid_peak_sun_hours');
      }
      if (project.cableLengthM != null && project.cableLengthM !== '') {
        const length = Number(project.cableLengthM);
        if (!Number.isFinite(length) || length < 0 || length > 9999.9 || Math.round(length * 10) !== length * 10) add('project', row, 'invalid_cable_length');
      }
      if ((project.loadProfile != null && !isRecord(project.loadProfile))
        || (project.aggregateLoad?.profile != null && !isRecord(project.aggregateLoad.profile))) add('project', row, 'invalid_load_profile');
      const window = project.backupWindow || project.aggregateLoad?.backupWindow;
      if (window != null && !isRecord(window)) add('project', row, 'invalid_backup_window');
      else if (isRecord(window)) {
        const start = window.start == null ? null : Number(window.start);
        const end = window.end == null ? null : Number(window.end);
        if ((start !== null && (!Number.isInteger(start) || start < 0 || start > 23))
          || (end !== null && (!Number.isInteger(end) || end < 0 || end > 24))) add('project', row, 'invalid_backup_window');
      }
      if (project.surveyMode === 'aggregate') {
        const aggregate = project.aggregateLoad;
        const daily = Number(aggregate?.dailyEnergyKwh), peak = Number(aggregate?.peakLoadKw);
        const surge = aggregate?.surgeExtraW == null || aggregate.surgeExtraW === '' ? 0 : Number(aggregate.surgeExtraW);
        if (!isRecord(aggregate) || !Number.isFinite(daily) || daily <= 0 || !Number.isFinite(peak) || peak <= 0
          || !Number.isFinite(surge) || surge < 0 || (aggregate.profile != null && !isRecord(aggregate.profile))) add('project', row, 'invalid_aggregate_survey');
      }
      if (!Array.isArray(project.appliances)) add('project', row, 'invalid_appliances');
      else {
        counts.appliances += project.appliances.length;
        project.appliances.forEach((appliance, index) => {
          const hoursPerDay = Number(appliance?.hours ?? appliance?.hoursPerDay);
          const hoursInWindow = Number(appliance?.backupHours ?? appliance?.hoursInWindow);
          const useFactor = Number(appliance?.useFactor ?? 1);
          const dutyCycle = Number(appliance?.dutyCycle ?? 1);
          if (!isRecord(appliance) || typeof appliance.name !== 'string' || !appliance.name.trim() || appliance.name.trim().length > 160
            || (appliance.category != null && (typeof appliance.category !== 'string' || appliance.category.trim().length > 60))
            || !Number.isInteger(Number(appliance.qty)) || Number(appliance.qty) < 1 || Number(appliance.qty) > 10000
            || !Number.isFinite(Number(appliance.watts)) || Number(appliance.watts) < 0 || Number(appliance.watts) > 100000000
            || !Number.isFinite(hoursPerDay) || hoursPerDay < 0 || hoursPerDay > 24
            || !Number.isFinite(hoursInWindow) || hoursInWindow < 0 || hoursInWindow > 24
            || !Number.isFinite(useFactor) || useFactor < 0 || useFactor > 1
            || !Number.isFinite(dutyCycle) || dutyCycle < 0 || dutyCycle > 1
            || (appliance.isMotor != null && typeof appliance.isMotor !== 'boolean')
            || (appliance.surgeMult != null && appliance.surgeMult !== '' && (!Number.isFinite(Number(appliance.surgeMult)) || Number(appliance.surgeMult) < 1 || Number(appliance.surgeMult) > 100))
            || (appliance.isMotor === true && (!Number.isFinite(Number(appliance.surgeMult)) || Number(appliance.surgeMult) < 1))) {
            add('appliance', index + 1, 'invalid_survey_item');
          }
        });
      }
      if (!Array.isArray(project.items) || project.items.length > 32768) add('project', row, 'invalid_quote_lines');
      else {
        counts.quotes += 1;
        counts.quoteVersions += 1 + (Array.isArray(project.revisions) ? project.revisions.length : 0);
        counts.quoteLines += project.items.length;
        project.items.forEach((line, index) => {
          validateLine(line, 'quote_line', index + 1, add);
          if (line?.catalogId && !catalogIds.has(line.catalogId)) add('quote_line', index + 1, 'missing_catalog_item');
        });
        (project.revisions || []).forEach(revision => (revision?.items || []).forEach((line, index) => {
          counts.quoteLines += 1;
          validateLine(line, 'quote_line', index + 1, add);
          if (line?.catalogId && !catalogIds.has(line.catalogId)) add('quote_line', index + 1, 'missing_catalog_item');
        }));
      }
    });

    workspace.catalog.forEach((item, index) => {
      const row = index + 1;
      if (!isRecord(item)) { add('catalog_item', row, 'invalid_record'); return; }
      if (typeof item.id !== 'string' || !item.id.trim() || item.id.length > 200) add('catalog_item', row, 'invalid_legacy_id');
      else if (catalogIdsSeen.has(item.id)) add('catalog_item', row, 'duplicate_legacy_id');
      else catalogIdsSeen.add(item.id);
      if (!CATALOG_KIND.has(String(item.category || '').trim().toLowerCase())) add('catalog_item', row, 'unmapped_category');
      if (typeof item.name !== 'string' || !item.name.trim() || item.name.trim().length > 200) add('catalog_item', row, 'invalid_name');
      if (moneyKobo(item.cost ?? 0) === null || moneyKobo(item.price ?? 0) === null) add('catalog_item', row, 'invalid_price');
      if (!validOptionalText(item.sku, 120) || !validOptionalText(item.brand, 120)) add('catalog_item', row, 'invalid_brand_or_sku');
      if (item.technicalSpecs != null && !isRecord(item.technicalSpecs)) add('catalog_item', row, 'invalid_technical_specs');
      const warrantyMonths = item.warrantyMonths == null || item.warrantyMonths === '' ? null : Number(item.warrantyMonths);
      const warrantyYears = item.warrantyYears == null || item.warrantyYears === '' ? null : Number(item.warrantyYears);
      if ((warrantyMonths !== null && (!Number.isInteger(warrantyMonths) || warrantyMonths < 0 || warrantyMonths > 1200))
        || (warrantyYears !== null && (!Number.isFinite(warrantyYears) || warrantyYears < 0 || warrantyYears > 100))) add('catalog_item', row, 'invalid_warranty');
      if (item.updatedAt && !validIsoTimestamp(item.updatedAt)) add('catalog_item', row, 'invalid_updated_at');
    });

    if (workspace.customCategories != null && (!Array.isArray(workspace.customCategories) || workspace.customCategories.length > 50
      || workspace.customCategories.some(category => typeof category !== 'string' || category.trim().length < 2 || category.trim().length > 50 || /[<>\u0000-\u001f]/.test(category)))) {
      add('preferences', 0, 'invalid_custom_categories');
    }
    if (workspace.quoteDefaults != null && (!Array.isArray(workspace.quoteDefaults) || workspace.quoteDefaults.length > 1000)) add('preferences', 0, 'invalid_quote_defaults');
    else (workspace.quoteDefaults || []).forEach((row, index) => {
      if (!isRecord(row) || typeof row.catalogId !== 'string' || !catalogIds.has(row.catalogId)
        || !Number.isInteger(Number(row.qty)) || Number(row.qty) < 1 || Number(row.qty) > 999
        || (row.maxInverterKva != null && (!Number.isFinite(Number(row.maxInverterKva)) || Number(row.maxInverterKva) < 0))
        || (row.maxSolarKw != null && (!Number.isFinite(Number(row.maxSolarKw)) || Number(row.maxSolarKw) < 0))) add('preferences', index + 1, 'invalid_quote_default');
    });
    if (workspace.sizingParams != null && (!isRecord(workspace.sizingParams) || !jsonWithinLimit(workspace.sizingParams, 20_000))) add('preferences', 0, 'invalid_sizing_defaults');
    if (workspace.sizingParamsVersion != null && !validOptionalText(workspace.sizingParamsVersion, 120)) add('preferences', 0, 'invalid_sizing_defaults_version');
    if (installer.copilot != null) {
      const copilot = installer.copilot;
      if (!isRecord(copilot) || typeof copilot.consentVersion !== 'string' || !copilot.consentVersion.trim()
        || !Array.isArray(copilot.messages) || copilot.messages.length > 80
        || (copilot.consentAt && !validIsoTimestamp(copilot.consentAt))) add('copilot', 0, 'invalid_copilot_state');
      else copilot.messages.forEach((message, index) => {
        if (!isRecord(message) || !['user', 'assistant'].includes(message.role)
          || typeof message.content !== 'string' || message.content.length > 4000
          || (message.createdAt && !validIsoTimestamp(message.createdAt))) add('copilot', index + 1, 'invalid_copilot_message');
      });
    }

    const invoiceIds = new Set();
    const invoiceNumbers = new Set();
    const invoiceStageReferences = new Set();
    workspace.invoices.forEach((invoice, index) => {
      const row = index + 1;
      if (!isRecord(invoice)) { add('invoice', row, 'invalid_record'); return; }
      if (typeof invoice.id !== 'string' || !invoice.id.trim() || invoice.id.length > 200) add('invoice', row, 'invalid_legacy_id');
      else if (invoiceIds.has(invoice.id)) add('invoice', row, 'duplicate_legacy_id');
      else invoiceIds.add(invoice.id);
      if (typeof invoice.projectId !== 'string' || !projectIds.has(invoice.projectId)) add('invoice', row, 'missing_project');
      if (!INVOICE_STATUS.has(String(invoice.status || '').trim().toLowerCase())) add('invoice', row, 'unmapped_status');
      if (invoice.createdAt && !validLegacyTimestamp(invoice.createdAt)) add('invoice', row, 'invalid_created_at');
      if (invoice.issuedAt && !validIsoTimestamp(invoice.issuedAt)) add('invoice', row, 'invalid_issued_at');
      if (!validOptionalText(invoice.number, 200) || !validOptionalText(invoice.stage, 200)
        || !validOptionalText(invoice.referenceCode, 200)) add('invoice', row, 'invalid_invoice_metadata');
      const number = String(invoice.number || invoice.id || '').trim();
      if (!number) add('invoice', row, 'invalid_invoice_number');
      else if (invoiceNumbers.has(number)) add('invoice', row, 'duplicate_invoice_number');
      else invoiceNumbers.add(number);
      if (invoice.referenceCode) {
        if (invoiceStageReferences.has(invoice.referenceCode)) add('invoice', row, 'duplicate_stage_reference');
        else invoiceStageReferences.add(invoice.referenceCode);
      }
      if (invoice.revision != null && (!Number.isInteger(Number(invoice.revision)) || Number(invoice.revision) < 1 || Number(invoice.revision) > 10000)) {
        add('invoice', row, 'invalid_revision_number');
      }
      if (invoice.pendingRevision) add('invoice', row, 'pending_revision_not_migratable');
      const total = moneyKobo(invoice.amount), paid = moneyKobo(invoice.paid ?? 0);
      if (total === null || total <= 0 || paid === null || paid > total) add('invoice', row, 'invalid_totals');
      if (!validIsoDate(invoice.due)) add('invoice', row, 'invalid_due_date');
      if (!Array.isArray(invoice.items) || invoice.items.length === 0 || invoice.items.length > 32768) add('invoice', row, 'missing_invoice_lines');
      else {
        counts.invoiceLines += invoice.items.length;
        let lineTotal = 0;
        invoice.items.forEach((line, lineIndex) => {
          validateLine(line, 'invoice_line', lineIndex + 1, add);
          if (line?.catalogId && !catalogIds.has(line.catalogId)) add('invoice_line', lineIndex + 1, 'missing_catalog_item');
          const price = moneyKobo(line?.price), quantity = Number(line?.qty);
          if (price !== null && Number.isFinite(quantity) && quantity > 0) lineTotal += Math.round(price * quantity);
        });
        if (total !== null && lineTotal !== total) add('invoice', row, 'invoice_line_total_mismatch');
      }
      if (invoice.payments != null && !Array.isArray(invoice.payments)) add('invoice', row, 'invalid_payments');
      const payments = Array.isArray(invoice.payments) ? invoice.payments : [];
      if (invoice.paymentNotices != null && !Array.isArray(invoice.paymentNotices)) add('notice', row, 'invalid_payment_notices');
      const paymentNotices = Array.isArray(invoice.paymentNotices) ? invoice.paymentNotices : [];
      counts.notices += paymentNotices.length;
      const noticeReferences = new Set();
      paymentNotices.forEach((notice, noticeIndex) => {
        const amount = notice?.amount == null ? null : moneyKobo(notice.amount);
        const status = String(notice?.status || 'Needs installer verification').trim().toLowerCase();
        const validStatus = ['needs installer verification', 'pending', 'awaiting review', 'verified and recorded', 'accepted', 'verified', 'rejected', 'declined'].includes(status);
        const reference = notice?.reference;
        if (!isRecord(notice) || (amount !== null && amount <= 0) || !validOptionalText(reference, 200)
          || typeof reference !== 'string' || !reference.trim() || !validStatus || !validIsoTimestamp(notice.createdAt)
          || (notice.resolvedAt && !validIsoTimestamp(notice.resolvedAt))) add('notice', noticeIndex + 1, 'invalid_payment_notice');
        if (typeof reference === 'string' && reference.trim()) {
          const key = reference.trim().toLowerCase();
          if (noticeReferences.has(key)) add('notice', noticeIndex + 1, 'duplicate_notice_reference');
          noticeReferences.add(key);
        }
      });
      counts.payments += payments.length;
      let paymentTotal = 0;
      const paymentReferences = new Set();
      payments.forEach((payment, paymentIndex) => {
        const amount = moneyKobo(payment?.amount);
        if (!isRecord(payment) || amount === null || amount <= 0) add('payment', paymentIndex + 1, 'invalid_amount');
        else paymentTotal += amount;
        if (!['manual_transfer', 'cash', 'payment_link', 'virtual_account'].includes(payment?.method)) {
          add('payment', paymentIndex + 1, 'ambiguous_payment_method');
        }
        if (payment?.kind != null && payment.kind !== 'receipt') add('payment', paymentIndex + 1, 'unsupported_payment_kind');
        if (payment?.reference != null) {
          if (typeof payment.reference !== 'string' || payment.reference.length > 200) add('payment', paymentIndex + 1, 'invalid_reference');
          else if (payment.reference && paymentReferences.has(payment.reference.trim().toLowerCase())) add('payment', paymentIndex + 1, 'duplicate_reference');
          else if (payment.reference) paymentReferences.add(payment.reference.trim().toLowerCase());
        }
        if (!validLegacyTimestamp(payment?.date) && !validLegacyTimestamp(payment?.createdAt)) {
          add('payment', paymentIndex + 1, 'ambiguous_payment_date');
        }
        if (!validOptionalText(payment?.note, 2000)) add('payment', paymentIndex + 1, 'invalid_payment_note');
      });
      if (paid !== null && paid > 0 && !payments.length) add('invoice', row, 'paid_without_ledger_entries');
      else if (paid !== null && payments.length && paymentTotal !== paid) add('invoice', row, 'payment_total_mismatch');
      const normalizedStatus = INVOICE_STATUS.get(String(invoice.status || '').trim().toLowerCase());
      if (paid !== null && total !== null && ((normalizedStatus === 'paid' && paid !== total) || (normalizedStatus === 'partial' && (paid <= 0 || paid >= total)))) {
        add('invoice', row, 'status_payment_mismatch');
      }
      if (String(invoice.status || '').trim().toLowerCase() === 'revised' && !invoice.replacedBy) add('invoice', row, 'revision_missing_replacement');
    });
    const invoiceById = new Map(workspace.invoices.filter(isRecord).map(invoice => [invoice.id, invoice]));
    const revisionChildren = new Map();
    workspace.invoices.filter(isRecord).forEach((invoice, index) => {
      if (!invoice.replaces) return;
      if (!revisionChildren.has(invoice.replaces)) revisionChildren.set(invoice.replaces, []);
      revisionChildren.get(invoice.replaces).push({ invoice, row: index + 1 });
    });
    counts.quotes += workspace.invoices.filter(isRecord).filter(invoice => !invoice.replaces).length;
    counts.quoteVersions += workspace.invoices.filter(isRecord).length;
    workspace.invoices.forEach((invoice, index) => {
      if (isRecord(invoice) && invoice.replacedBy && !invoiceIds.has(invoice.replacedBy)) add('invoice', index + 1, 'missing_replacement_invoice');
      if (isRecord(invoice) && invoice.replaces && !invoiceIds.has(invoice.replaces)) add('invoice', index + 1, 'missing_original_invoice');
      if (isRecord(invoice) && invoice.replaces && invoiceById.has(invoice.replaces)) {
        const parent = invoiceById.get(invoice.replaces);
        if (parent.replacedBy !== invoice.id) add('invoice', index + 1, 'revision_links_mismatch');
        if (parent.projectId !== invoice.projectId) add('invoice', index + 1, 'revision_project_mismatch');
        const expectedRevision = Number(parent.revision || 1) + 1;
        if (invoice.revision != null && Number(invoice.revision) !== expectedRevision) add('invoice', index + 1, 'revision_sequence_gap');
        if (Number(parent.paid || 0) > Number(invoice.paid || 0)) add('invoice', index + 1, 'revision_paid_decreased');
        if (!hasPaymentCarryForward(parent.payments || [], invoice.payments || [])) add('invoice', index + 1, 'revision_payment_history_not_carried_forward');
        if (!hasNoticeCarryForward(parent.paymentNotices || [], invoice.paymentNotices || [])) add('invoice', index + 1, 'revision_notice_history_not_carried_forward');
      } else if (isRecord(invoice) && !invoice.replaces && invoice.revision != null && Number(invoice.revision) !== 1) {
        add('invoice', index + 1, 'revision_sequence_gap');
      }
      if (isRecord(invoice) && invoice.replacedBy && invoiceById.has(invoice.replacedBy)
        && invoiceById.get(invoice.replacedBy).replaces !== invoice.id) add('invoice', index + 1, 'revision_links_mismatch');
      if (isRecord(invoice) && revisionChildren.get(invoice.id)?.length > 1) add('invoice', index + 1, 'revision_branching');
      if (isRecord(invoice)) {
        const seen = new Set([invoice.id]);
        let nextId = invoice.replacedBy;
        while (nextId && invoiceById.has(nextId)) {
          if (seen.has(nextId)) { add('invoice', index + 1, 'revision_cycle'); break; }
          seen.add(nextId);
          nextId = invoiceById.get(nextId).replacedBy;
        }
      }
    });
  });

  if (store.sessions != null && !Array.isArray(store.sessions)) add('session', 0, 'invalid_sessions');
  else {
    const sessionHashes = new Set();
    for (const [index, session] of (store.sessions || []).entries()) {
      const ownerRow = installerRows.get(String(session?.installerId || '').toLowerCase()) || 0;
      currentInstallerRow = ownerRow;
      if (!isRecord(session) || !/^[a-f0-9]{64}$/i.test(String(session.hash || ''))
        || !Number.isSafeInteger(session.expires) || session.expires <= 0
        || !Number.isFinite(new Date(session.expires).getTime())) {
        add('session', index + 1, 'invalid_session');
        continue;
      }
      const hash = session.hash.toLowerCase();
      if (sessionHashes.has(hash)) add('session', index + 1, 'duplicate_session_hash');
      else sessionHashes.add(hash);
      if (!UUID.test(String(session.installerId || '')) || !installerIds.has(String(session.installerId).toLowerCase())) {
        add('session', index + 1, 'missing_session_installer');
        continue;
      }
      if (session.expires > now) counts.sessions++;
    }
  }
  currentInstallerRow = 0;

  return { readyForMapping: blockers.length === 0, counts, blockers };
}

function hasPaymentCarryForward(previous, next) {
  const signature = payment => JSON.stringify([
    Number(payment?.amount), payment?.method || '', String(payment?.reference || '').trim(),
    payment?.createdAt || payment?.date || '', payment?.note || ''
  ]);
  const counts = new Map();
  for (const payment of next) counts.set(signature(payment), (counts.get(signature(payment)) || 0) + 1);
  for (const payment of previous) {
    const key = signature(payment), count = counts.get(key) || 0;
    if (!count) return false;
    counts.set(key, count - 1);
  }
  return true;
}

function hasNoticeCarryForward(previous, next) {
  const signature = notice => JSON.stringify([
    Number(notice?.amount), String(notice?.reference || '').trim().toLowerCase(),
    notice?.createdAt || ''
  ]);
  const counts = new Map();
  for (const notice of next) counts.set(signature(notice), (counts.get(signature(notice)) || 0) + 1);
  for (const notice of previous) {
    const key = signature(notice), count = counts.get(key) || 0;
    if (!count) return false;
    counts.set(key, count - 1);
  }
  return true;
}

function validateLine(line, entity, row, add) {
  if (!isRecord(line) || typeof line.label !== 'string' || !line.label.trim() || line.label.trim().length > 200) {
    add(entity, row, 'invalid_description');
    return;
  }
  const qty = Number(line.qty), price = moneyKobo(line.price), cost = moneyKobo(line.cost ?? 0);
  if (!Number.isFinite(qty) || qty <= 0 || qty > 100000 || price === null || cost === null) add(entity, row, 'invalid_line_values');
}

module.exports = { analyzeLegacyBackfill, CATALOG_KIND, PROJECT_STATUS, INVOICE_STATUS, hasPaymentCarryForward, hasNoticeCarryForward };
