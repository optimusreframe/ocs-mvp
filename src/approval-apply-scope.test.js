import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { approvalMutationAgencyMatches, runScopedApprovalApply } from './approval-apply-scope.js';

test('approval mutation projections require the same agency before invalidation', () => {
  assert.equal(approvalMutationAgencyMatches('agency-A','agency-A'),true);
  assert.equal(approvalMutationAgencyMatches('agency-A','agency-B'),false);
  assert.equal(approvalMutationAgencyMatches('','agency-A'),false);
});

test('approval application discards a response when role or agency scope changes before it resolves', async () => {
  let scope = 'reviewer-a|agency-a';
  let resolveMutation;
  const applied = [];
  const stale = [];
  const errors = [];
  const finished = [];
  const operation = runScopedApprovalApply({
    expectedScope: scope,
    getCurrentScope: () => scope,
    mutate: () => new Promise(resolve => { resolveMutation = resolve; }),
    apply: result => applied.push(result),
    onStale: outcome => stale.push(outcome),
    onError: error => errors.push(error),
    onFinally: () => finished.push(true),
  });

  scope = 'reviewer-b|agency-b';
  resolveMutation({ claimId: 'synthetic-old-agency-claim' });

  assert.deepEqual(await operation, { status: 'stale', committed: true, result: { claimId: 'synthetic-old-agency-claim' } });
  assert.deepEqual(applied, []);
  assert.deepEqual(errors, []);
  assert.deepEqual(stale, [{ committed: true, result: { claimId: 'synthetic-old-agency-claim' } }]);
  assert.deepEqual(finished, []);
});

test('current approval application exposes the result and runs cleanup; current failures report safely', async () => {
  const events = [];
  const applied = await runScopedApprovalApply({
    expectedScope: 'agency-a', getCurrentScope: () => 'agency-a',
    mutate: async () => ({ claimId: 'synthetic-claim-a' }),
    apply: result => events.push(`apply:${result.claimId}`),
    onFinally: () => events.push('finally'),
  });
  assert.equal(applied.status, 'applied');
  assert.deepEqual(events, ['apply:synthetic-claim-a', 'finally']);

  const expected = new Error('synthetic local failure');
  const failed = await runScopedApprovalApply({
    expectedScope: 'agency-a', getCurrentScope: () => 'agency-a',
    mutate: async () => { throw expected; },
    onError: error => events.push(error), onFinally: () => events.push('finally-failure'),
  });
  assert.equal(failed.status, 'failed');
  assert.equal(failed.error, expected);
  assert.equal(events.at(-2), expected);
  assert.equal(events.at(-1), 'finally-failure');
});

test('a confirmed approval apply reports its committed result when its authorization scope turns stale', async () => {
  let scope='agency-A';let resolveMutation;const events=[];
  const operation=runScopedApprovalApply({expectedScope:scope,getCurrentScope:()=>scope,mutate:()=>new Promise(resolve=>{resolveMutation=resolve}),apply:()=>events.push('apply'),onStale:outcome=>events.push(outcome),onFinally:()=>events.push('finally')});
  scope='agency-B';resolveMutation({claimId:'synthetic-claim-A'});
  const result=await operation;
  assert.equal(result.status,'stale');
  assert.equal(result.committed,true);
  assert.deepEqual(events,[{committed:true,result:{claimId:'synthetic-claim-A'}}]);
});

test('approved intake UI uses the scoped apply guard before changing approval and intake projections', async () => {
  const source = await readFile(new URL('./full-demo.js', import.meta.url), 'utf8');
  assert.match(source, /import \{ approvalMutationAgencyMatches, runScopedApprovalApply \} from '\.\/approval-apply-scope\.js'/);
  assert.match(source, /const context=ensureLocalApprovalContext\(\),actor=localApprovalRequestActor\(\)/);
  assert.match(source, /runScopedApprovalApply\(\{\s*expectedScope:context,\s*getCurrentScope:\(\)=>localApprovalContext\(\)===context&&localApprovalRequestActor\(\)===actor\?context:'',/);
  assert.match(source, /if\(context!==localApprovalContext\(\)\|\|actor!==localApprovalRequestActor\(\)\)\{ensureLocalApprovalContext\(\);renderLocalApprovals\(\);return\}/);
  assert.match(source, /syncLocalEmailIntakeApproval\(\{\.\.\.item,status:'approved',claimId:result\.body\.claimId\},\{applied:true\}\)/);
  assert.match(source, /onStale:outcome=>\{if\(outcome\?\.committed\)invalidateLocalApprovedIntakeReadModels\(agencyId\)/);
  assert.match(source, /function invalidateLocalApprovedIntakeReadModels\(agencyId\)\{\s*if\(!approvalMutationAgencyMatches\(agencyId,/);
});

test('approval proposal CRUD and approved document generation reconcile confirmed writes before stale exits', async () => {
  const source = await readFile(new URL('./full-demo.js', import.meta.url), 'utf8');
  const submit=source.match(/async function submitLocalApprovalForm\(form\)\{[\s\S]*?\n\}/)?.[0]??'';
  const change=source.match(/async function changeLocalApprovalStatus\(id,version,action,decision,decisionNote=''\)\{[\s\S]*?\n\}/)?.[0]??'';
  const document=source.match(/async function persistApprovedAiDocument\(item\)\{[\s\S]*?\n\}/)?.[0]??'';
  assert.match(submit,/reconcileCommittedScopedMutation\(\{isCurrent,invalidate:\(\)=>invalidateLocalApprovalMutationReadModels\(agencyId/);
  assert.match(change,/reconcileCommittedScopedMutation\(\{isCurrent,invalidate:\(\)=>invalidateLocalApprovalMutationReadModels\(agencyId/);
  assert.match(document,/reconcileCommittedScopedMutation\(\{isCurrent,invalidate:/);
  assert.match(document,/invalidateLocalDocumentReadModels\(null,item\.claimId\)/);
  assert.doesNotMatch(submit,/if\(context!==localApprovalContext\(\)\)return;/);
  assert.doesNotMatch(change,/if\(context!==localApprovalContext\(\)\)return;/);
  assert.doesNotMatch(document,/if\(context!==localApprovalContext\(\)\)return;/);
});
