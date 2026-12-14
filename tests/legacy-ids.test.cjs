const assert = require('node:assert/strict');
const test = require('node:test');
const { LEGACY_ENTITIES, deterministicLegacyUuid, resolveLegacyEntityId } = require('../server/db/legacy-ids');

const installerId = '9d8e061b-f72f-4d71-a45d-b45fcf954d0b';

class QueryClient {
  constructor(results) { this.results = results; this.calls = []; }
  async query(sql, values) { this.calls.push({ sql, values }); return this.results.shift(); }
}

test('legacy entity IDs are tenant-scoped canonical UUID mappings', async () => {
  const canonicalId = '28d20a63-c54b-4bf9-96e8-e2cb6cad5164';
  const client = new QueryClient([{ rows: [{ canonical_id: canonicalId }] }]);
  const resolved = await resolveLegacyEntityId(client, installerId, 'project', 'prj-123', { schema: 'sunwise_test' });
  assert.equal(resolved, canonicalId);
  assert.match(client.calls[0].sql, /"sunwise_test"\."legacy_entity_ids"/);
  assert.match(client.calls[0].sql, /ON CONFLICT \(installer_id, entity, legacy_id\) DO NOTHING/);
  assert.deepEqual(client.calls[0].values.slice(0, 3), [installerId, 'project', 'prj-123']);
  assert.match(client.calls[0].values[3], /^[0-9a-f-]{36}$/i);
});

test('legacy UUID candidates are deterministic per tenant, entity, and legacy ID', () => {
  const first = deterministicLegacyUuid(installerId, 'project', 'prj-123');
  assert.equal(first, deterministicLegacyUuid(installerId, 'project', 'prj-123'));
  assert.match(first, /^[0-9a-f]{8}-[0-9a-f]{4}-5[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);
  assert.notEqual(first, deterministicLegacyUuid('28d20a63-c54b-4bf9-96e8-e2cb6cad5164', 'project', 'prj-123'));
  assert.notEqual(first, deterministicLegacyUuid(installerId, 'quote', 'prj-123'));
  assert.notEqual(first, deterministicLegacyUuid(installerId, 'project', 'prj-124'));
});

test('legacy ID resolution returns the previously assigned UUID after a concurrent claim', async () => {
  const canonicalId = '28d20a63-c54b-4bf9-96e8-e2cb6cad5164';
  const client = new QueryClient([{ rows: [] }, { rows: [{ canonical_id: canonicalId }] }]);
  assert.equal(await resolveLegacyEntityId(client, installerId, 'catalog_item', 'eq-7'), canonicalId);
  assert.equal(client.calls.length, 2);
  assert.deepEqual(client.calls[1].values, [installerId, 'catalog_item', 'eq-7']);
});

test('legacy ID resolution rejects invalid tenant, entity, ID, client, or schema before querying', async () => {
  const client = new QueryClient([]);
  await assert.rejects(resolveLegacyEntityId(null, installerId, 'project', 'p1'), /transaction client/);
  await assert.rejects(resolveLegacyEntityId(client, 'not-a-uuid', 'project', 'p1'), /installer UUID/);
  await assert.rejects(resolveLegacyEntityId(client, installerId, 'unsupported', 'p1'), /entity type/);
  await assert.rejects(resolveLegacyEntityId(client, installerId, 'project', ''), /Legacy ID/);
  await assert.rejects(resolveLegacyEntityId(client, installerId, 'project', 'x'.repeat(201)), /Legacy ID/);
  await assert.rejects(resolveLegacyEntityId(client, installerId, 'project', 'p1', { schema: 'unsafe-name;' }), /DATABASE_SCHEMA/);
  assert.throws(() => deterministicLegacyUuid(installerId, 'unsupported', 'p1'), /entity type/);
  assert.equal(client.calls.length, 0);
  assert.deepEqual([...LEGACY_ENTITIES], ['customer', 'project', 'catalog_item', 'quote', 'quote_version', 'invoice', 'invoice_stage', 'payment', 'message', 'notice', 'customer_link', 'design', 'journal_entry', 'project_photo']);
});
