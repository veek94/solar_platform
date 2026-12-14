const test = require('node:test');
const assert = require('node:assert/strict');
const { checkWorkspaceProjectLimit, isActiveWorkspaceProject } = require('../server/workspace-plan');

function project(id, status = 'Quote ready') {
  return { id, status };
}

test('Free workspace permits three active projects and rejects an added fourth', () => {
  const two = [project('p1'), project('p2')];
  assert.equal(checkWorkspaceProjectLimit('free', two, [...two, project('p3')]).allowed, true);

  const three = [...two, project('p3')];
  assert.deepEqual(checkWorkspaceProjectLimit('free', three, [...three, project('p4')]), {
    allowed: false,
    code: 'plan_limit',
    plan: 'free',
    planAvailable: true,
    activeProjectCount: 4,
    maxActiveProjects: 3
  });
});

test('editing existing projects is allowed at the plan limit and completing one frees a slot', () => {
  const three = [project('p1'), project('p2'), project('p3')];
  const edited = three.map(item => ({ ...item, name: 'Updated' }));
  assert.equal(checkWorkspaceProjectLimit('free', three, edited).allowed, true);

  const completed = [...three.slice(0, 2), project('p3', 'Completed')];
  assert.equal(isActiveWorkspaceProject(completed[2]), false);
  assert.equal(checkWorkspaceProjectLimit('free', three, [...completed, project('p4')]).allowed, true);
});

test('higher plans are not capped and unknown plans fail closed when adding a project', () => {
  const four = [project('p1'), project('p2'), project('p3'), project('p4')];
  assert.equal(checkWorkspaceProjectLimit('pro', four, [...four, project('p5')]).allowed, true);
  assert.equal(checkWorkspaceProjectLimit('unknown', [], [project('p1')]).code, 'plan_unavailable');
  assert.equal(checkWorkspaceProjectLimit('unknown', [], []).planAvailable, false);
});

test('projects without IDs cannot evade the active-project limit', () => {
  const three = [project(undefined), project(undefined), project(undefined)];
  const result = checkWorkspaceProjectLimit('free', three, [...three, project(undefined)]);
  assert.equal(result.allowed, false);
  assert.equal(result.activeProjectCount, 4);
});
