const assert = require('node:assert/strict');
const test = require('node:test');
const { PROJECT_TRANSITIONS, canMove, transitionProject } = require('../server/commands/state-machines');

test('project workflow only allows the specified forward transitions and quote revision path', () => {
  assert.equal(canMove(PROJECT_TRANSITIONS, 'survey', 'quoted'), true);
  assert.equal(canMove(PROJECT_TRANSITIONS, 'quoted', 'survey'), true);
  assert.equal(canMove(PROJECT_TRANSITIONS, 'accepted', 'closed'), false);
  assert.equal(canMove(PROJECT_TRANSITIONS, 'closed', 'survey'), false);
});

test('project transition checks tenant and optimistic version before updating', async () => {
  const calls = [];
  const pool = { async query(sql, params) {
    calls.push({ sql, params });
    if (sql.startsWith('SELECT status')) return { rows: [{ status: 'survey', version: 4 }] };
    return { rows: [{ status: 'quoted', version: 5 }] };
  } };
  const result = await transitionProject(pool, 'installer-a', 'project-a', 4, 'quoted');
  assert.equal(result.version, 5);
  assert.ok(calls.every(({ sql, params }) => sql.includes('installer_id = $2') && params[1] === 'installer-a'));
  assert.match(calls[1].sql, /version = \$3 RETURNING/);
});

test('project transitions return 404-style null for foreign records and 409 for stale versions', async () => {
  const missing = { async query() { return { rows: [] }; } };
  assert.equal(await transitionProject(missing, 'installer-b', 'project-a', 1, 'quoted'), null);
  const stale = { async query() { return { rows: [{ status: 'survey', version: 3 }] }; } };
  await assert.rejects(transitionProject(stale, 'installer-a', 'project-a', 2, 'quoted'), (error) => error.status === 409 && error.currentVersion === 3);
});

test('invalid project transitions never issue an update', async () => {
  let updates = 0;
  const pool = { async query(sql) {
    if (sql.startsWith('UPDATE')) updates += 1;
    return { rows: [{ status: 'survey', version: 1 }] };
  } };
  await assert.rejects(transitionProject(pool, 'i', 'p', 1, 'accepted'), (error) => error.code === 'invalid_transition');
  assert.equal(updates, 0);
});
