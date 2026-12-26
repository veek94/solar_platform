'use strict';

const DEFAULT_CATALOG_IMPORT_TIMEOUT_MS = 240_000;
const MIN_PRODUCTION_TIMEOUT_MS = 15_000;
const MAX_CATALOG_IMPORT_TIMEOUT_MS = 300_000;

function catalogImportTimeoutMs(value, { testMode = false } = {}) {
  if (value == null || value === '') return DEFAULT_CATALOG_IMPORT_TIMEOUT_MS;
  const parsed = Number(value);
  const minimum = testMode ? 50 : MIN_PRODUCTION_TIMEOUT_MS;
  return Number.isSafeInteger(parsed) && parsed >= minimum && parsed <= MAX_CATALOG_IMPORT_TIMEOUT_MS
    ? parsed : DEFAULT_CATALOG_IMPORT_TIMEOUT_MS;
}

module.exports = { DEFAULT_CATALOG_IMPORT_TIMEOUT_MS, MAX_CATALOG_IMPORT_TIMEOUT_MS, catalogImportTimeoutMs };
