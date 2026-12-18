'use strict';

const { encryptField } = require('../security');
const { normalizeAppliances } = require('./repository');
const { deterministicLegacyUuid } = require('./legacy-ids');
const { CATALOG_KIND, PROJECT_STATUS } = require('./legacy-backfill-preflight');

function isRecord(value) { return !!value && typeof value === 'object' && !Array.isArray(value); }

function mappedLegacyId(installerId, entity, legacyId, idMap) {
  return idMap?.get(`${entity}\0${legacyId}`) || deterministicLegacyUuid(installerId, entity, legacyId);
}

function requiredText(value, label, maxLength) {
  const text = typeof value === 'string' ? value.trim() : '';
  if (!text || text.length > maxLength) throw new Error(`Legacy ${label} is missing or invalid.`);
  return text;
}

function optionalText(value, label, maxLength) {
  if (value == null || value === '') return null;
  if (typeof value !== 'string' || value.length > maxLength || /[\u0000-\u001f]/.test(value)) {
    throw new Error(`Legacy ${label} is invalid.`);
  }
  return value.trim() || null;
}

function moneyKobo(value, label) {
  const amount = Number(value);
  if (!Number.isFinite(amount) || amount < 0 || amount > Number.MAX_SAFE_INTEGER / 100) throw new Error(`Legacy ${label} is invalid.`);
  const result = Math.round(amount * 100);
  if (!Number.isSafeInteger(result)) throw new Error(`Legacy ${label} is invalid.`);
  return result;
}

function isoTimestamp(value, label, { dateOnly = false } = {}) {
  if (value == null || value === '') return null;
  if (dateOnly && typeof value === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(value)) {
    const date = new Date(`${value}T00:00:00.000Z`);
    if (Number.isFinite(date.getTime()) && date.toISOString().slice(0, 10) === value) return date.toISOString();
  }
  if (typeof value !== 'string'
    || !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,9})?(?:Z|[+-]\d{2}:\d{2})$/i.test(value)
    || !Number.isFinite(Date.parse(value))) throw new Error(`Legacy ${label} timestamp is invalid.`);
  return value;
}

function encryptOptional(value, field, rowId, fieldKeys, activeKid) {
  if (!value) return null;
  if (!Number.isInteger(Number(activeKid)) || !fieldKeys?.[Number(activeKid)]) {
    throw new Error('FIELD_KEYS and FIELD_KEY_ACTIVE are required to migrate customer contacts.');
  }
  return encryptField(value, fieldKeys, activeKid, `customers.${field}:${rowId}`);
}

function catalogKind(value) {
  return CATALOG_KIND.get(String(value || '').trim().toLowerCase()) || null;
}

function productKey(item) {
  const label = [item.brand, item.name].filter(value => typeof value === 'string' && value.trim()).join(' ');
  const normalized = label.normalize('NFKC').trim().replace(/\s+/g, ' ').toLocaleLowerCase('en');
  return normalized || null;
}

function priceHistoryRows(installer, catalogIds, catalogByLegacyId) {
  const entries = Array.isArray(installer.priceHistory) ? installer.priceHistory : [];
  return entries.map(entry => {
    if (!isRecord(entry)) throw new Error('Legacy price history record is invalid.');
    const legacyCatalogId = String(entry.catalogItemId || '');
    const catalogItemId = catalogIds.get(legacyCatalogId) || null;
    const catalogItem = catalogByLegacyId.get(legacyCatalogId);
    const expectedProductKey = catalogItem ? productKey(catalogItem) : null;
    const storedProductKey = String(entry.productKey || expectedProductKey || '').normalize('NFKC').trim().replace(/\s+/g, ' ').toLocaleLowerCase('en');
    if (!storedProductKey || (expectedProductKey && storedProductKey !== expectedProductKey)) throw new Error('Legacy price history product key does not match its inventory item.');
    const region = String(entry.region || 'NG').trim().toUpperCase();
    if (!/^[A-Z0-9_-]{1,40}$/.test(region)) throw new Error('Legacy price history region is invalid.');
    const source = String(entry.source || 'installer');
    if (!['installer', 'distributor_import', 'supplier_import'].includes(source)) throw new Error('Legacy price history source is invalid.');
    const kobo = (value, label) => {
      const number = Number(value);
      if (!Number.isSafeInteger(number) || number < 0) throw new Error(`Legacy price history ${label} is invalid.`);
      return number;
    };
    const validFrom = String(entry.validFrom || '').trim();
    const parsedValidFrom = isoTimestamp(validFrom, 'price history valid-from', { dateOnly: true });
    if (!parsedValidFrom) throw new Error('Legacy price history valid-from date is missing.');
    const recordedAt = isoTimestamp(String(entry.recordedAt || ''), 'price history recorded-at');
    if (!recordedAt) throw new Error('Legacy price history recorded-at timestamp is missing.');
    return {
      installer_id: installer.id,
      catalog_item_id: catalogItemId,
      product_key: expectedProductKey || storedProductKey,
      region,
      cost_kobo: kobo(entry.costKobo, 'cost'),
      price_kobo: kobo(entry.priceKobo, 'selling price'),
      source,
      valid_from: parsedValidFrom.slice(0, 10),
      recorded_at: recordedAt
    };
  });
}

function catalogSpecs(item) {
  const technical = isRecord(item.technicalSpecs) ? structuredClone(item.technicalSpecs) : {};
  const legacy = {};
  for (const key of ['capacity', 'unit', 'dimension', 'spec', 'stock', 'warrantyYears', 'icon']) {
    if (item[key] !== undefined && item[key] !== null && item[key] !== '') legacy[key] = item[key];
  }
  return Object.keys(legacy).length ? { ...technical, legacy } : technical;
}

function warrantyMonths(item) {
  if (item.warrantyMonths == null || item.warrantyMonths === '') {
    if (item.warrantyYears == null || item.warrantyYears === '') return null;
    const years = Number(item.warrantyYears);
    if (!Number.isFinite(years) || years < 0 || years > 100) throw new Error('Legacy catalog warranty is invalid.');
    return Math.round(years * 12);
  }
  const months = Number(item.warrantyMonths);
  if (!Number.isInteger(months) || months < 0 || months > 1200) throw new Error('Legacy catalog warranty is invalid.');
  return months;
}

function applianceRows(projectId, appliances) {
  const compatible = appliances.map(appliance => ({
    name: appliance?.name,
    category: appliance?.category,
    qty: Number(appliance?.qty),
    watts: Number(appliance?.watts),
    useFactor: appliance?.useFactor == null ? undefined : Number(appliance.useFactor),
    dutyCycle: appliance?.dutyCycle == null ? undefined : Number(appliance.dutyCycle),
    isMotor: appliance?.isMotor,
    surgeMult: appliance?.surgeMult == null ? undefined : Number(appliance.surgeMult),
    hoursPerDay: Number(appliance?.hours ?? appliance?.hoursPerDay),
    hoursInWindow: Number(appliance?.backupHours ?? appliance?.hoursInWindow)
  }));
  return normalizeAppliances(compatible).map((appliance, position) => ({
    project_id: projectId,
    position,
    name: appliance.name,
    category: appliance.category,
    qty: appliance.qty,
    watts: appliance.watts,
    use_factor: appliance.useFactor,
    duty_cycle: appliance.dutyCycle,
    is_motor: appliance.isMotor,
    surge_mult: appliance.surgeMult,
    hours_per_day: appliance.hoursPerDay,
    hours_in_window: appliance.hoursInWindow
  }));
}

function aggregateValues(project) {
  if (project.surveyMode !== 'aggregate') return {};
  const aggregate = project.aggregateLoad;
  if (!isRecord(aggregate)) throw new Error('Legacy aggregate survey details are missing.');
  const result = {};
  const copyScaled = (source, target, scale) => {
    if (aggregate[source] == null || aggregate[source] === '') return;
    const value = Number(aggregate[source]);
    if (!Number.isFinite(value) || value < 0 || !Number.isFinite(value * scale)) throw new Error(`Legacy aggregate survey ${source} is invalid.`);
    result[target] = value * scale;
  };
  copyScaled('dailyEnergyKwh', 'aggregate_daily_wh', 1000);
  copyScaled('peakLoadKw', 'aggregate_running_w', 1000);
  copyScaled('surgeExtraW', 'aggregate_surge_extra_w', 1);
  if (aggregate.backupWindow != null) result.backupWindow = aggregate.backupWindow;
  return result;
}

/**
 * Build the normalized installer, catalog, customer, project, and survey rows
 * from one validated legacy installer snapshot. The function never writes to
 * PostgreSQL; a future transaction writer can consume these deterministic rows.
 */
function buildLegacyCoreRows(installer, { fieldKeys, activeKid, idMap } = {}) {
  if (!isRecord(installer) || typeof installer.id !== 'string') throw new Error('Legacy installer record is invalid.');
  const workspace = installer.workspace;
  if (!isRecord(workspace) || !Array.isArray(workspace.projects) || !Array.isArray(workspace.catalog)) {
    throw new Error('Legacy workspace core data is invalid.');
  }

  const catalogByLegacyId = new Map();
  const catalogSourceByLegacyId = new Map();
  const catalogItems = workspace.catalog.map(item => {
    if (!isRecord(item) || typeof item.id !== 'string' || !item.id.trim()) throw new Error('Legacy catalog item ID is invalid.');
    const id = mappedLegacyId(installer.id, 'catalog_item', item.id, idMap);
    if (catalogByLegacyId.has(item.id)) throw new Error('Legacy catalog item ID is duplicated.');
    catalogByLegacyId.set(item.id, id);
    catalogSourceByLegacyId.set(item.id, item);
    const kind = catalogKind(item.category);
    if (!kind) throw new Error('Legacy catalog category cannot be mapped.');
    const name = requiredText(item.name, 'catalog item name', 200);
    const updatedAt = isoTimestamp(item.updatedAt, 'catalog updatedAt');
    return {
      id,
      installer_id: installer.id,
      kind,
      product_key: productKey(item),
      sku: optionalText(item.sku, 'catalog SKU', 120),
      name,
      brand: optionalText(item.brand, 'catalog brand', 120),
      cost_kobo: moneyKobo(item.cost ?? 0, 'catalog cost'),
      price_kobo: moneyKobo(item.price ?? 0, 'catalog price'),
      warranty_months: warrantyMonths(item),
      specs: catalogSpecs(item),
      active: item.active !== false,
      ...(updatedAt ? { updated_at: updatedAt } : {})
    };
  });

  const customerRows = new Map();
  const projectRows = [];
  const applianceRowsFlat = [];
  const designs = [];
  for (const project of workspace.projects) {
    if (!isRecord(project) || typeof project.id !== 'string' || !project.id.trim()) throw new Error('Legacy project ID is invalid.');
    const legacyCustomerId = optionalText(project.customerId, 'customer ID', 200) || project.id;
    const customerId = mappedLegacyId(installer.id, 'customer', legacyCustomerId, idMap);
    const projectId = mappedLegacyId(installer.id, 'project', project.id, idMap);
    const name = requiredText(project.customer, 'customer name', 160);
    const contacts = {
      name,
      phone: optionalText(project.phone, 'customer phone', 40),
      email: optionalText(project.email, 'customer email', 254),
      address: optionalText(project.address, 'customer address', 240),
      doNotContact: project.doNotContact === true
    };
    const priorCustomer = customerRows.get(customerId);
    if (priorCustomer && JSON.stringify(priorCustomer.source) !== JSON.stringify(contacts)) {
      throw new Error('Legacy customer records with the same ID contain conflicting details.');
    }
    if (!priorCustomer) {
      customerRows.set(customerId, {
        source: contacts,
        row: {
          id: customerId,
          installer_id: installer.id,
          name: contacts.name,
          phone_enc: encryptOptional(contacts.phone, 'phone_enc', customerId, fieldKeys, activeKid),
          email_enc: encryptOptional(contacts.email, 'email_enc', customerId, fieldKeys, activeKid),
          address_enc: encryptOptional(contacts.address, 'address_enc', customerId, fieldKeys, activeKid),
          do_not_contact: contacts.doNotContact
        }
      });
    }

    const status = PROJECT_STATUS.get(String(project.status || '').trim().toLowerCase());
    if (!status) throw new Error('Legacy project status cannot be mapped.');
    if (!Array.isArray(project.appliances)) throw new Error('Legacy project appliances are invalid.');
    const aggregate = aggregateValues(project);
    const loadProfile = project.loadProfile ?? project.aggregateLoad?.profile;
    if (loadProfile != null && !isRecord(loadProfile)) throw new Error('Legacy project load profile is invalid.');
    const row = {
      id: projectId,
      installer_id: installer.id,
      customer_id: customerId,
      title: requiredText(project.name, 'project title', 160),
      status,
      survey_mode: project.surveyMode === 'aggregate' ? 'aggregate' : 'detailed',
      ...(project.backup == null && project.aggregateLoad?.backupHours == null ? {} : { backup_hours: Number(project.backup ?? project.aggregateLoad.backupHours) }),
      state_code: optionalText(project.state, 'project state', 80),
      city: optionalText(project.city, 'project city', 100),
      building_type: optionalText(project.type, 'project type', 80),
      load_mode: project.surveyMode === 'aggregate' ? 'aggregate' : 'detailed',
      off_grid: project.offGrid === true,
      psh_design: project.psh == null || project.psh === '' ? null : Number(project.psh),
      psh_source: optionalText(project.pshSource, 'peak sun-hours source', 160),
      ...(isRecord(loadProfile) ? { load_profile: structuredClone(loadProfile) } : {}),
      ...(isRecord(project.designParams) ? { design_params: structuredClone(project.designParams) } : {}),
      ...(isRecord(project.installationProgress) ? { installation_progress: structuredClone(project.installationProgress) } : {}),
      ...(isRecord(project.offlineSync) ? { offline_sync: structuredClone(project.offlineSync) } : {}),
      ...(isRecord(project.customerRequest) ? { customer_request: structuredClone(project.customerRequest) } : {}),
      ...(isRecord(project.catalogSizingPlan) ? { catalog_sizing_plan: structuredClone(project.catalogSizingPlan) } : {}),
      ...(isRecord(project.electricalReview) ? { electrical_review: structuredClone(project.electricalReview) } : {}),
      ...(Array.isArray(project.quoteSizingWarnings) ? { quote_sizing_warnings: structuredClone(project.quoteSizingWarnings) } : {}),
      ...(project.validity == null ? {} : { quote_validity: optionalText(project.validity, 'quote validity', 120) }),
      ...(aggregate.aggregate_daily_wh !== undefined ? { aggregate_daily_wh: aggregate.aggregate_daily_wh } : {}),
      ...(aggregate.aggregate_running_w !== undefined ? { aggregate_running_w: aggregate.aggregate_running_w } : {}),
      ...(aggregate.aggregate_surge_extra_w !== undefined ? { aggregate_surge_extra_w: aggregate.aggregate_surge_extra_w } : {}),
      ...(project.cableLengthM == null || project.cableLengthM === '' ? {} : { cable_length_m: Math.round(Number(project.cableLengthM) * 10) / 10 }),
      ...(project.createdAt || project.created ? { created_at: isoTimestamp(project.createdAt || project.created, 'project createdAt', { dateOnly: true }) } : {}),
      ...(project.updatedAt ? { updated_at: isoTimestamp(project.updatedAt, 'project updatedAt') } : {})
    };
    if (row.psh_design !== null && (!Number.isFinite(row.psh_design) || row.psh_design < 1 || row.psh_design > 8)) throw new Error('Legacy project peak sun-hours value is invalid.');
    if (row.backup_hours !== undefined && (!Number.isFinite(row.backup_hours) || row.backup_hours < 0 || row.backup_hours > 24)) throw new Error('Legacy project backup hours are invalid.');
    const window = project.backupWindow || aggregate.backupWindow;
    if (isRecord(window)) {
      const start = window.start == null ? null : Number(window.start);
      const end = window.end == null ? null : Number(window.end);
      if (start !== null && (!Number.isInteger(start) || start < 0 || start > 23)) throw new Error('Legacy backup start hour is invalid.');
      if (end !== null && (!Number.isInteger(end) || end < 0 || end > 24)) throw new Error('Legacy backup end hour is invalid.');
      if (start !== null) row.backup_start = start;
      if (end !== null) row.backup_end = end;
    }
    if (project.cableLengthM != null && project.cableLengthM !== '') {
      const length = Number(project.cableLengthM);
      if (!Number.isFinite(length) || length < 0 || length > 9999.9 || Math.round(length * 10) !== length * 10) throw new Error('Legacy project cable length is invalid.');
    }
    projectRows.push(row);
    applianceRowsFlat.push(...applianceRows(projectId, project.appliances));
    if (isRecord(project.design)) {
      const createdAt = isoTimestamp(project.updatedAt || project.createdAt || project.created, 'design createdAt', { dateOnly: true });
      designs.push({
        id: mappedLegacyId(installer.id, 'design', project.id, idMap),
        project_id: projectId,
        sizing_version: optionalText(project.sizingVersion, 'design sizing version', 120) || 'legacy-unknown',
        input: {
          surveyMode: project.surveyMode === 'aggregate' ? 'aggregate' : 'detailed',
          appliances: structuredClone(project.appliances),
          ...(isRecord(project.aggregateLoad) ? { aggregateLoad: structuredClone(project.aggregateLoad) } : {}),
          ...(isRecord(project.designParams) ? { sizingParams: structuredClone(project.designParams) } : {}),
          ...(project.psh == null ? {} : { peakSunHours: Number(project.psh) }),
          ...(project.pshSource == null ? {} : { peakSunHoursSource: optionalText(project.pshSource, 'peak sun-hours source', 160) })
        },
        result: structuredClone(project.design),
        ...(createdAt ? { created_at: createdAt } : {})
      });
    }
  }

  const priceHistory = priceHistoryRows(installer, catalogByLegacyId, catalogSourceByLegacyId);

  return {
    customers: [...customerRows.values()].map(record => record.row),
    projects: projectRows,
    appliances: applianceRowsFlat,
    catalogItems,
    priceHistory,
    designs
  };
}

module.exports = { buildLegacyCoreRows, catalogSpecs, catalogKind, warrantyMonths, productKey, priceHistoryRows };
