import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { reconcileWorkflowMutation, workflowMutationAgencyMatches } from './workflow-mutation-scope.js';

test('late confirmed workflow writes invalidate the source agency without applying stale UI state', () => {
  const calls = [];
  const result = reconcileWorkflowMutation({
    expectedAgencyId: 'agency-a', currentAgencyId: 'agency-a', isCurrent: () => false,
    invalidate: () => calls.push('invalidate'), apply: () => calls.push('apply'),
  });
  assert.deepEqual(result, { status: 'stale', committed: true, sameAgency: true });
  assert.deepEqual(calls, ['invalidate']);
});

test('current workflow writes invalidate before applying their confirmed result', () => {
  const calls = [];
  const result = reconcileWorkflowMutation({
    expectedAgencyId: 'agency-a', currentAgencyId: 'agency-a', isCurrent: () => true,
    invalidate: () => calls.push('invalidate'), apply: () => calls.push('apply'),
  });
  assert.deepEqual(result, { status: 'applied', committed: true, sameAgency: true });
  assert.deepEqual(calls, ['invalidate', 'apply']);
});

test('a workflow write committed in another tenant cannot change the active tenant projection', () => {
  const calls = [];
  assert.equal(workflowMutationAgencyMatches('agency-a', 'agency-b'), false);
  const result = reconcileWorkflowMutation({
    expectedAgencyId: 'agency-a', currentAgencyId: 'agency-b', isCurrent: () => true,
    invalidate: () => calls.push('invalidate'), apply: () => calls.push('apply'),
  });
  assert.deepEqual(result, { status: 'stale', committed: true, sameAgency: false });
  assert.deepEqual(calls, []);
});

test('publish, archive and rollback reconcile committed writes and invalidate same-agency workflow projections', async () => {
  const source = await readFile(new URL('./full-demo.js', import.meta.url), 'utf8');
  assert.match(source, /import \{ reconcileWorkflowMutation, workflowMutationAgencyMatches \} from '\.\/workflow-mutation-scope\.js'/);
  for (const name of ['publishLocalWorkflow', 'archiveLocalWorkflow', 'rollbackLocalWorkflowVersion']) {
    const start = source.indexOf(`async function ${name}(`);
    const end = source.indexOf('\nasync function ', start + 1);
    const body = source.slice(start, end);
    assert.match(body, /reconcileWorkflowMutation\(\{/);
    assert.match(body, /expectedAgencyId:agencyId/);
    assert.match(body, /if\(reconciled\.status!=='applied'\)/);
  }
  const invalidator = source.match(/function invalidateLocalWorkflowMutationReadModels\([\s\S]*?\n\}/)?.[0] ?? '';
  assert.notEqual(invalidator, '', 'workflow drafts and version history must be invalidated together after publish or rollback');
  assert.match(invalidator, /workflowMutationAgencyMatches\(agencyId,activeCommunicationMatchAgencyId\(\)\)/);
  assert.match(invalidator, /localWorkflowWorkspace\.requestToken\+\+/);
  assert.match(invalidator, /localWorkflowWorkspace\.versionsRequest\+\+/);
});
