import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { setTaskAssignmentForAgency, taskAssignmentForAgency } from './task-assignment-scope.js';

const demoSource = readFileSync(fileURLToPath(new URL('./full-demo.js', import.meta.url)), 'utf8');

test('task assignments stay isolated when agencies use the same synthetic title', () => {
  const scoped = setTaskAssignmentForAgency({}, 'agency-a', 'Review estimate', 'Alex Parker · demo');
  assert.equal(taskAssignmentForAgency({ scopedAssignments: scoped, agencyId: 'agency-a', taskTitle: 'Review estimate' }), 'Alex Parker · demo');
  assert.equal(taskAssignmentForAgency({ scopedAssignments: scoped, agencyId: 'agency-b', taskTitle: 'Review estimate' }), '');
});

test('legacy task assignments are visible only in the default demo agency', () => {
  const legacyAssignments = { 'Review estimate': 'Alex Parker · demo' };
  assert.equal(taskAssignmentForAgency({ legacyAssignments, agencyId: 'demo-agency', demoAgencyId: 'demo-agency', taskTitle: 'Review estimate' }), 'Alex Parker · demo');
  assert.equal(taskAssignmentForAgency({ legacyAssignments, agencyId: 'tenant-a', demoAgencyId: 'demo-agency', taskTitle: 'Review estimate' }), '');
});

test('scoped assignment updates preserve other agencies without mutating the prior state', () => {
  const before = { 'agency-a': { first: 'Jordan' } };
  const after = setTaskAssignmentForAgency(before, 'agency-b', 'second', 'Alex');
  assert.deepEqual(after, { 'agency-a': { first: 'Jordan' }, 'agency-b': { second: 'Alex' } });
  assert.deepEqual(before, { 'agency-a': { first: 'Jordan' } });
});

test('task cards read the active agency and the take-task action writes scoped status and activity', () => {
  assert.match(demoSource, /taskAssignmentForAgency\(\{scopedAssignments:state\.taskAssignmentsByAgency,legacyAssignments:state\.taskAssignments,agencyId:activeCommunicationMatchAgencyId\(\),demoAgencyId:DEMO_AGENCY_ID,taskTitle:title\}\)/);
  assert.match(demoSource, /setTaskAssignmentForAgency\(state\.taskAssignmentsByAgency,activeCommunicationMatchAgencyId\(\),taskName,'Alex Parker · demo'\)/);
  assert.match(demoSource, /logCommunicationActivity\('task-assigned-demo'/);
});

test('demo reset clears task assignments through the main local state key', () => {
  assert.match(demoSource, /taskAssignmentsByAgency: \{\}/);
  assert.match(demoSource, /const DEMO_STORAGE_KEYS = \[STORE_KEY,/);
  assert.match(demoSource, /clearDemoStateStorage\(storage, DEMO_STORAGE_KEYS\)/);
});
