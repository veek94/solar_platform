const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const path = require('node:path');
const test = require('node:test');
const { parseInvariantQueries, assertDatabaseInvariants } = require('../scripts/check-invariants');

test('invariant SQL includes all required zero-row financial and quote checks', async () => {
  const sql = await fs.readFile(path.join(__dirname, '..', 'scripts', 'invariants.sql'), 'utf8');
  const queries = parseInvariantQueries(sql);
  assert.deepEqual(queries.map((query) => query.name), [
    'stage_amounts_match_invoice',
    'paid_invoices_have_settled_stages',
    'reversal_does_not_exceed_receipt',
    'accepted_quote_has_accepted_project'
  ]);
  const reversalCheck = queries.find((query) => query.name === 'reversal_does_not_exceed_receipt').sql;
  assert.match(reversalCheck, /sum\(reversal\.amount_kobo\)/i);
  assert.match(reversalCheck, /group by receipt\.id, receipt\.amount_kobo/i);
});

test('database invariant runner succeeds only when every query returns zero rows', async () => {
  let index = 0;
  const client = { async query(sql) {
    if (sql.startsWith('SET search_path')) return { rows: [] };
    index += 1;
    return { rows: [] };
  } };
  const queries = [1, 2, 3, 4].map((n) => ({ name: `invariant_${n}`, sql: `SELECT ${n}` }));
  await assertDatabaseInvariants({ client, schema: 'sunwise_test', queries });
  assert.equal(index, 4);
  await assert.rejects(assertDatabaseInvariants({
    client: { async query(sql) { return sql.startsWith('SET search_path') ? { rows: [] } : { rows: [{ id: 'bad-row' }] }; } },
    schema: 'sunwise_test',
    queries: [{ name: 'broken_balance', sql: 'SELECT id FROM invoices' }]
  }), /Invariant broken_balance returned 1 row/);
  await assert.rejects(assertDatabaseInvariants({ client, schema: 'bad";drop', queries }), /valid PostgreSQL schema/);
});
