import assert from 'node:assert/strict';
import test from 'node:test';
import { readFile } from 'node:fs/promises';
import { beginClaimDetailTabRequest, beginCustomerClaimDetailOperation, claimDetailResponseBelongsToClaim, claimMutationReadModelScopeMatches, isCurrentClaimDetailTabRequest, isCurrentCustomerClaimDetailOperation, isSameCustomerClaimDetailOperationContext, reconcileCommittedScopedMutation, runScopedCustomerClaimMutation } from './claim-detail-response-scope.js';

const claimId = '11111111-1111-4111-8111-111111111111';
const otherClaimId = '22222222-2222-4222-8222-222222222222';

test('claim-linked list tabs reject rows outside the requested claim', () => {
  for (const tab of ['tasks', 'documents', 'notes', 'email', 'phone']) {
    assert.equal(claimDetailResponseBelongsToClaim(tab, { items: [{ claimId }] }, claimId), true, `${tab} accepts a matching row`);
    assert.equal(claimDetailResponseBelongsToClaim(tab, { items: [{ claimId: otherClaimId }] }, claimId), false, `${tab} rejects a foreign row`);
    assert.equal(claimDetailResponseBelongsToClaim(tab, { items: [{ claimId: null }] }, claimId), false, `${tab} rejects an unlinked row`);
    assert.equal(claimDetailResponseBelongsToClaim(tab, { items: [] }, claimId), true, `${tab} accepts an empty page`);
    assert.equal(claimDetailResponseBelongsToClaim(tab, {}, claimId), false, `${tab} rejects a malformed page`);
  }
});

test('claim singleton and activity tabs validate their canonical claim reference', () => {
  assert.equal(claimDetailResponseBelongsToClaim('activity', { claimId, items: [] }, claimId), true);
  assert.equal(claimDetailResponseBelongsToClaim('activity', { claimId: otherClaimId, items: [] }, claimId), false);
  assert.equal(claimDetailResponseBelongsToClaim('workflow', { id: claimId }, claimId), true);
  assert.equal(claimDetailResponseBelongsToClaim('workflow', { id: otherClaimId }, claimId), false);
  assert.equal(claimDetailResponseBelongsToClaim('customFields', { entityType: 'claim', entityId: claimId }, claimId), true);
  assert.equal(claimDetailResponseBelongsToClaim('customFields', { entityType: 'client', entityId: claimId }, claimId), false);
  assert.equal(claimDetailResponseBelongsToClaim('customFields', { entityType: 'claim', entityId: otherClaimId }, claimId), false);
});

test('new requests supersede older requests for the same claim detail tab only', () => {
  const detail = { requestVersions: {} };
  const oldNotesRequest = beginClaimDetailTabRequest(detail, 'notes');
  const otherTabRequest = beginClaimDetailTabRequest(detail, 'tasks');
  const currentNotesRequest = beginClaimDetailTabRequest(detail, 'notes');
  assert.equal(isCurrentClaimDetailTabRequest(detail, 'notes', oldNotesRequest), false);
  assert.equal(isCurrentClaimDetailTabRequest(detail, 'notes', currentNotesRequest), true);
  assert.equal(isCurrentClaimDetailTabRequest(detail, 'tasks', otherTabRequest), true);
});

test('claim detail response scope revalidates actor, role, agency, client, claim, tab, request and read capability', () => {
  const operation=beginCustomerClaimDetailOperation({actor:'adjuster-demo',role:'Adjuster',agencyContext:'agency-A-v4',clientId:'client-A',claimId:'claim-A',tab:'documents',requestContextVersion:11});
  const current={actor:'adjuster-demo',role:'Adjuster',agencyContext:'agency-A-v4',clientId:'client-A',claimId:'claim-A',tab:'documents',requestContextVersion:11,canRead:true};
  assert.equal(isCurrentCustomerClaimDetailOperation(operation,current),true);
  assert.equal(isSameCustomerClaimDetailOperationContext(operation,current),true);
  for(const [field,value] of [['actor','admin-demo'],['role','Admin'],['agencyContext','agency-B-v1'],['clientId','client-B'],['claimId','claim-B'],['tab','tasks'],['requestContextVersion',12],['canRead',false]]){
    assert.equal(isCurrentCustomerClaimDetailOperation(operation,{...current,[field]:value}),false,`${field} invalidates the late read`);
    if(!['tab','canRead'].includes(field))assert.equal(isSameCustomerClaimDetailOperationContext(operation,{...current,[field]:value}),false,`${field} invalidates workspace cleanup`);
  }
  assert.equal(isSameCustomerClaimDetailOperationContext(operation,{...current,tab:'tasks',canRead:false}),true,'cleanup may clear local busy state after navigating away or losing read access');
  assert.equal(Object.isFrozen(operation),true);
  assert.throws(()=>beginCustomerClaimDetailOperation({...operation,agencyContext:''}),/context is required/);
  assert.throws(()=>beginCustomerClaimDetailOperation({...operation,clientId:''}),/missing: clientId/);
});

test('claim mutation response is discarded after agency change or permission revocation', async () => {
  const operation = beginCustomerClaimDetailOperation({ actor: 'adjuster-a', role: 'Adjuster', agencyContext: 'agency-a|claims.write:allowed', clientId: 'client-a', claimId: 'claim-a', tab: 'workflow', requestContextVersion: 5 });
  const initial = { actor: 'adjuster-a', role: 'Adjuster', agencyContext: 'agency-a|claims.write:allowed', clientId: 'client-a', claimId: 'claim-a', tab: 'workflow', requestContextVersion: 5, canRead: true };

  for (const current of [
    { ...initial, actor: 'admin-b', role: 'Admin', agencyContext: 'agency-b|claims.write:allowed', clientId: 'client-b', claimId: 'claim-b' },
    { ...initial, canRead: false },
  ]) {
    let resolveMutation;
    const applied = [];
    const stale = [];
    const errors = [];
    const cleanup = [];
    const mutation = runScopedCustomerClaimMutation({
      operation,
      getCurrent: () => current,
      mutate: () => new Promise(resolve => { resolveMutation = resolve; }),
      apply: result => applied.push(result),
      onStale: () => stale.push(true),
      onError: error => errors.push(error),
      onFinally: () => cleanup.push(true),
    });
    resolveMutation({ stage: 'closed' });
    assert.equal((await mutation).status, 'stale');
    assert.deepEqual(applied, []);
    assert.deepEqual(stale, [true]);
    assert.deepEqual(errors, []);
    assert.equal(cleanup.length, current.canRead ? 0 : 1, 'same claim scope may clean its busy state after permission revocation');
  }
});

test('confirmed document publication always invalidates projections but applies UI only in the current authorized scope', () => {
  for (const current of [true, false]) {
    const effects=[];
    const result=reconcileCommittedScopedMutation({
      isCurrent:()=>current,
      invalidate:()=>effects.push('invalidate'),
      apply:()=>effects.push('apply'),
    });
    assert.equal(result,current);
    assert.deepEqual(effects,current?['invalidate','apply']:['invalidate']);
  }
});

test('claim mutation invalidation follows tenant and client even when role or permission context changed', () => {
  assert.equal(claimMutationReadModelScopeMatches({agencyId:'agency-A',clientId:'client-A',currentAgencyId:'agency-A',currentClientId:'client-A'}),true);
  assert.equal(claimMutationReadModelScopeMatches({agencyId:'agency-A',clientId:'client-A',currentAgencyId:'agency-A',currentClientId:'client-B'}),false);
  assert.equal(claimMutationReadModelScopeMatches({agencyId:'agency-A',clientId:'client-A',currentAgencyId:'agency-B',currentClientId:'client-A'}),false);
  assert.equal(claimMutationReadModelScopeMatches({agencyId:'',clientId:'client-A',currentAgencyId:'agency-A',currentClientId:'client-A'}),false);
});

test('Customer 360 workflow transitions use claim scope guards before applying and reloading', async () => {
  const source = await readFile(new URL('./full-demo.js', import.meta.url), 'utf8');
  const transition = source.match(/async function executeLocalClaimTransition\(button\)\{[\s\S]*?\n\}/)?.[0] || '';
  assert.match(transition, /beginCustomerClaimDetailOperation\(\{actor,role,agencyContext,clientId,claimId,tab:'workflow',requestContextVersion\}\)/);
  assert.match(transition, /runScopedCustomerClaimMutation\(\{/);
  assert.match(transition, /getCurrent:\(\)=>currentLocalClaimDetailOperationContext\(operation\)/);
  assert.match(transition, /if\(!isCurrent\(\)\)return;\s*detail\.data=\{\}/);
  assert.match(transition, /await loadLocalCustomerTab\('claims'\);if\(!isCurrent\(\)\)return;\s*await loadLocalClaimLinkedDetail\(claimId,'workflow'\)/);
});
