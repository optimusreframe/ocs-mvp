import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { invalidateApprovalPreviewCache, synchronizeApprovalAgencyContext } from './approval-preview-cache.js';

test('access-policy refresh drops approval previews and invalidates in-flight reads', () => {
  const state = {
    requestToken: 8, claimReferenceRequest: 3, claimsRequest: 5,
    actor: 'adjuster-a', items: [{ id: 'approval-1', preview: { content: 'private preview' } }],
    claims: [{ id: 'claim-1' }], claimsActor: 'adjuster-a', claimsCursor: 'cursor',
    claimsLoading: true, claimsMoreBusy: true, claimsPageError: 'old error', nextCursor: 'next',
    signatureDocsRequest: 4, signatureDocs: [{ id: 'document-private' }], signatureDocsClaimId: 'claim-private', signatureDocsLoading: true, signatureDocsError: 'old error',
    moreBusy: true, pageError: 'old page error', busy: true, error: 'old error', loaded: true,
    form: 'edit', editing: { id: 'approval-1' }, selectedId: 'approval-1', confirmation: { id: 'approval-1' },
  };

  invalidateApprovalPreviewCache(state);

  assert.deepEqual(state.items, []);
  assert.deepEqual(state.claims, []);
  assert.equal(state.actor, '');
  assert.equal(state.selectedId, '');
  assert.equal(state.editing, null);
  assert.equal(state.confirmation, null);
  assert.equal(state.loaded, false);
  assert.equal(state.busy, false);
  assert.equal(state.requestToken, 9);
  assert.equal(state.claimReferenceRequest, 4);
  assert.equal(state.claimsRequest, 6);
  assert.equal(state.signatureDocsRequest, 5);
  assert.deepEqual(state.signatureDocs, []);
  assert.equal(state.signatureDocsClaimId, '');
  assert.equal(state.signatureDocsLoading, false);
  assert.equal(state.signatureDocsError, '');
});

test('approval-cache invalidation also initializes safely from partial state', () => {
  const state = {};
  invalidateApprovalPreviewCache(state);
  assert.equal(state.requestToken, 1);
  assert.deepEqual(state.items, []);
  assert.equal(state.selectedId, '');
  assert.deepEqual(state.signatureDocs, []);
});

test('agency-context changes clear approval details, task choices, email drafts, and stale request generations', () => {
  const approvals = {
    context: 'agency-a|admin', requestToken: 4, claimReferenceRequest: 2, claimsRequest: 3, taskAssigneeRequest: 6,
    actor: 'admin-a', items: [{ id: 'approval-private' }], claims: [{ id: 'claim-private' }],
    claimsActor: 'admin-a', claimsCursor: 'claims-next', claimsLoading: true, claimsMoreBusy: true,
    claimsPageError: 'old', nextCursor: 'next', moreBusy: true, pageError: 'old', busy: true,
    error: 'old', loaded: true, form: 'edit', editing: { id: 'approval-private' }, selectedId: 'approval-private',
    confirmation: { id: 'approval-private' }, q: 'OCS-PRIVATE-CLAIM', status: 'pending', focusId: 'approval-private', taskAssignees: [{ membershipId: 'member-private' }],
    taskFormId: 'approval-private', taskAssigneesLoading: true, taskAssigneesError: 'old', taskApplyBusy: true,
  };
  const emailDrafts = { request: 5, actor: 'admin-a', context: 'agency-a|admin', items: [{ id: 'email-private' }], nextCursor: 'email-next', busy: true, moreBusy: true, error: 'old', pageError: 'old' };

  assert.equal(synchronizeApprovalAgencyContext(approvals, emailDrafts, 'agency-b|admin'), true);
  assert.equal(approvals.context, 'agency-b|admin');
  assert.deepEqual(approvals.items, []);
  assert.deepEqual(approvals.claims, []);
  assert.deepEqual(approvals.taskAssignees, []);
  assert.equal(approvals.selectedId, '');
  assert.equal(approvals.q, '');
  assert.equal(approvals.status, '');
  assert.equal(approvals.focusId, '');
  assert.equal(approvals.taskFormId, '');
  assert.equal(approvals.loaded, false);
  assert.equal(approvals.requestToken, 5);
  assert.equal(approvals.taskAssigneeRequest, 7);
  assert.deepEqual(emailDrafts.items, []);
  assert.equal(emailDrafts.context, '');
  assert.equal(emailDrafts.request, 6);
  assert.equal(emailDrafts.busy, false);
  approvals.q = 'keep-query'; approvals.status = 'pending'; approvals.focusId = 'keep-focus';
  assert.equal(synchronizeApprovalAgencyContext(approvals, emailDrafts, 'agency-b|admin'), false);
  assert.equal(approvals.q, 'keep-query');
  assert.equal(approvals.status, 'pending');
  assert.equal(approvals.focusId, 'keep-focus');
});

test('capability refresh wires cache invalidation before rendering approval surfaces', async () => {
  const source = await readFile(new URL('./full-demo.js', import.meta.url), 'utf8');
  const handler = source.match(/window\.addEventListener\('ocs:capabilities-updated',(event)?=>\{([\s\S]*?)\n  \}\);/)?.[2] ?? '';
  assert.match(handler, /invalidateApprovalPreviewCache\(localApprovals\)/);
  assert.match(handler, /localEmailApprovalDrafts\.request\+\+/);
  assert.match(handler, /localEmailApprovalDrafts\.items=\[\]/);
  assert.match(handler, /active==='approvals'[\s\S]*?loadLocalApprovals\(\)/);
  assert.match(handler, /active==='email'[\s\S]*?loadEmailApprovalDrafts\(\)/);
});

test('approval and email review reads are scoped to actor, role, agency and verified capabilities', async () => {
  const source = await readFile(new URL('./full-demo.js', import.meta.url), 'utf8');
  assert.match(source, /const localApprovalContext=\(\)=>`\$\{localApprovalRequestActor\(\)\}\|\$\{state\.roleDemo\}\|\$\{staffAuthSession\.snapshot\.selectedAgency\?\.agencyId\|\|DEMO_AGENCY_ID\}/);
  assert.match(source, /function ensureLocalApprovalContext\(\)\{const context=localApprovalContext\(\);synchronizeApprovalAgencyContext\(localApprovals,localEmailApprovalDrafts,context\)/);
  assert.match(source, /token!==localApprovals\.requestToken\|\|context!==localApprovalContext\(\)\|\|actor!==localApprovalRequestActor\(\)/);
  assert.match(source, /request!==localApprovals\.claimsRequest\|\|context!==localApprovalContext\(\)\|\|actor!==localApiDemoActor\(\)/);
  assert.match(source, /request===localEmailApprovalDrafts\.request&&context===`\$\{localApiDemoActor\(\)\}\|\$\{state\.roleDemo\}\|\$\{staffAuthSession\.snapshot\.selectedAgency\?\.agencyId\|\|DEMO_AGENCY_ID\}/);
});

test('ordinary approval invalidation clears all Task preparation controls with one new assignee generation',()=>{
 const state={taskAssigneeRequest:7,taskAssignees:[{membershipId:'private-member'}],taskFormId:'private-approval',taskAssigneesLoading:true,taskAssigneesError:'old',taskApplyBusy:true,focusId:'private-approval',replacementState:{attempt:{key:'old'}},taskAssigneesCursor:'old-cursor',taskAssigneesPageError:'old-page-error',taskFormDraft:{approvalId:'old'},q:'keep-query',status:'pending'};
 invalidateApprovalPreviewCache(state);assert.equal(state.taskAssigneeRequest,8);assert.deepEqual(state.taskAssignees,[]);assert.equal(state.taskFormId,'');assert.equal(state.taskAssigneesLoading,false);assert.equal(state.taskAssigneesError,'');assert.equal(state.taskApplyBusy,false);assert.equal(state.focusId,'');assert.equal(state.replacementState,null);assert.equal(state.taskAssigneesCursor,null);assert.equal(state.taskAssigneesPageError,'');assert.equal(state.taskFormDraft,null);assert.equal(state.q,'keep-query');assert.equal(state.status,'pending');
});
