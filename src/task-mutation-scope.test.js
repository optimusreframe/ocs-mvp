import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { reconcileTaskMutation, taskMutationAgencyMatches } from './task-mutation-scope.js';

test('late confirmed task writes invalidate same-agency projections without applying stale UI state', () => {
  const calls = [];
  const result = reconcileTaskMutation({ expectedAgencyId: 'agency-a', currentAgencyId: 'agency-a', isCurrent: () => false, invalidate: () => calls.push('invalidate'), apply: () => calls.push('apply') });
  assert.deepEqual(result, { status: 'stale', committed: true, sameAgency: true });
  assert.deepEqual(calls, ['invalidate']);
});

test('current task writes invalidate before applying their response', () => {
  const calls = [];
  const result = reconcileTaskMutation({ expectedAgencyId: 'agency-a', currentAgencyId: 'agency-a', isCurrent: () => true, invalidate: () => calls.push('invalidate'), apply: () => calls.push('apply') });
  assert.deepEqual(result, { status: 'applied', committed: true, sameAgency: true });
  assert.deepEqual(calls, ['invalidate', 'apply']);
});

test('confirmed task writes from a different agency cannot alter the active agency projections', () => {
  const calls = [];
  assert.equal(taskMutationAgencyMatches('agency-a', 'agency-b'), false);
  const result = reconcileTaskMutation({ expectedAgencyId: 'agency-a', currentAgencyId: 'agency-b', isCurrent: () => true, invalidate: () => calls.push('invalidate'), apply: () => calls.push('apply') });
  assert.deepEqual(result, { status: 'stale', committed: true, sameAgency: false });
  assert.deepEqual(calls, []);
});

test('task create, edit, status and checklist mutations reconcile successful writes before consuming stale context', async () => {
  const source = await readFile(new URL('./full-demo.js', import.meta.url), 'utf8');
  assert.match(source, /import \{ reconcileTaskMutation, taskMutationAgencyMatches \} from '\.\/task-mutation-scope\.js'/);
  for (const name of ['updateLocalTaskChecklistItem', 'submitLocalTaskChecklistForm', 'updateLocalTask']) {
    const start = source.indexOf(`async function ${name}(`);
    const end = source.indexOf('\n  async function ', start + 1);
    const body = source.slice(start, end);
    assert.match(body, /reconcileTaskMutation\(\{/);
    assert.match(body, /expectedAgencyId:agencyId/);
  }
  const submit=source.match(/async function submitLocalTaskForm\([\s\S]*?\n  \}/)?.[0]??'';
  assert.match(submit,/await persistLocalTaskFormMutation\(\{context,agencyId,taskId/);
  const persist=source.match(/async function persistLocalTaskFormMutation\([\s\S]*?\n  \}/)?.[0]??'';
  assert.match(persist,/reconcileTaskMutation\(\{/);
  assert.match(persist,/expectedAgencyId:operation\.agencyId/);
  assert.match(persist,/invalidateLocalTaskMutationReadModels\(operation\.agencyId/);
  const invalidator = source.match(/function invalidateLocalTaskMutationReadModels\([\s\S]*?\n  \}/)?.[0] ?? '';
  assert.notEqual(invalidator, '', 'tasks, checklist, activity, calendar and claim projections require invalidation');
  assert.match(invalidator, /taskMutationAgencyMatches\(agencyId,activeCommunicationMatchAgencyId\(\)\)/);
  assert.match(invalidator, /invalidateCustomerClaimReadModels\(\{reload:false\}\)/);
  assert.match(invalidator, /localTaskCalendar\.request\+\+/);
});
