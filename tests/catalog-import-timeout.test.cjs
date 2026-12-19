'use strict';

const assert = require('node:assert/strict');
const { test } = require('node:test');
const { DEFAULT_CATALOG_IMPORT_TIMEOUT_MS, MAX_CATALOG_IMPORT_TIMEOUT_MS, catalogImportTimeoutMs } = require('../server/catalog-import-timeout');

test('catalog import timeout defaults to three minutes and rejects unsafe configuration', () => {
  assert.equal(DEFAULT_CATALOG_IMPORT_TIMEOUT_MS, 180_000);
  assert.equal(catalogImportTimeoutMs(undefined), DEFAULT_CATALOG_IMPORT_TIMEOUT_MS);
  assert.equal(catalogImportTimeoutMs(''), DEFAULT_CATALOG_IMPORT_TIMEOUT_MS);
  assert.equal(catalogImportTimeoutMs('300000'), MAX_CATALOG_IMPORT_TIMEOUT_MS);
  assert.equal(catalogImportTimeoutMs('999999'), DEFAULT_CATALOG_IMPORT_TIMEOUT_MS);
  assert.equal(catalogImportTimeoutMs('not-a-number'), DEFAULT_CATALOG_IMPORT_TIMEOUT_MS);
  assert.equal(catalogImportTimeoutMs('1000'), DEFAULT_CATALOG_IMPORT_TIMEOUT_MS, 'production cannot reduce the timeout below 15 seconds');
  assert.equal(catalogImportTimeoutMs('1000', { testMode: true }), 1000, 'tests can exercise timeout handling quickly');
});
