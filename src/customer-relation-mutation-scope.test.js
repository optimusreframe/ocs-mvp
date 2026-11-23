import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { customerRelationMutationAgencyMatches, reconcileCustomerRelationMutation } from './customer-relation-mutation-scope.js';

test('a confirmed relation write invalidates same-agency projections after role or tab context changes', () => {
  const calls = [];
  const result = reconcileCustomerRelationMutation({
    expectedAgencyId: 'agency-a', currentAgencyId: 'agency-a', isCurrent: () => false,
    invalidate: () => calls.push('invalidate'), apply: () => calls.push('apply'),
  });
  assert.deepEqual(result, { status: 'stale', committed: true, sameAgency: true });
  assert.deepEqual(calls, ['invalidate']);
});

test('a current confirmed relation write invalidates before applying its response', () => {
  const calls = [];
  const result = reconcileCustomerRelationMutation({
    expectedAgencyId: 'agency-a', currentAgencyId: 'agency-a', isCurrent: () => true,
    invalidate: () => calls.push('invalidate'), apply: () => calls.push('apply'),
  });
  assert.deepEqual(result, { status: 'applied', committed: true, sameAgency: true });
  assert.deepEqual(calls, ['invalidate', 'apply']);
});

test('a confirmed relation write cannot invalidate another active agency', () => {
  const calls = [];
  assert.equal(customerRelationMutationAgencyMatches('agency-a', 'agency-b'), false);
  const result = reconcileCustomerRelationMutation({
    expectedAgencyId: 'agency-a', currentAgencyId: 'agency-b', isCurrent: () => true,
    invalidate: () => calls.push('invalidate'), apply: () => calls.push('apply'),
  });
  assert.deepEqual(result, { status: 'stale', committed: true, sameAgency: false });
  assert.deepEqual(calls, []);
});

test('property, policy and claim writers reconcile successful writes before stale context can return', async () => {
  const source = await readFile(new URL('./full-demo.js', import.meta.url), 'utf8');
  assert.match(source, /import \{ customerRelationMutationAgencyMatches, reconcileCustomerRelationMutation \} from '\.\/customer-relation-mutation-scope\.js'/);
  for (const name of ['saveLocalCustomerEntity', 'archiveLocalCustomerEntity', 'deleteLocalCustomerProperty', 'deleteLocalCustomerPolicy']) {
    const start = source.indexOf(`async function ${name}(`);
    const end = source.indexOf('\n}', start + 1);
    const body = source.slice(start, end);
    assert.notEqual(body, '', `${name} should exist`);
    const write = body.search(/localCustomerRequest\([^\n]*(?:method|headers)|localCustomerRequest\([^\n]*\{method:/);
    const reconcile = body.indexOf('reconcileCustomerRelationMutation', write);
    assert.ok(write >= 0 && reconcile > write, `${name} must reconcile after the confirmed API write`);
    assert.match(body.slice(reconcile), /expectedAgencyId:agencyId/);
    assert.doesNotMatch(body.slice(write, reconcile), /if\(!context\.isWorkspaceCurrent\(\)\)return|if\(!isSameWorkspace\(\)\)return/);
  }
  const invalidator = source.match(/function invalidateLocalCustomerEntityMutationReadModels\([\s\S]*?\n\}/)?.[0] ?? '';
  assert.notEqual(invalidator, '', 'a same-agency relation invalidator should exist');
  assert.match(invalidator, /customerRelationMutationAgencyMatches\(agencyId/);
  assert.match(invalidator, /localCustomerWorkspace\.clientId===clientId/);
  assert.match(invalidator, /invalidateCustomerClaimReadModels\(\{reload:false\}\)/);
  assert.match(invalidator, /localCustomerTabAllowed\(localCustomerWorkspace\.tab\)/);
});

test('profile, client deletion and policyholder writes reconcile committed changes across stale UI contexts', async () => {
  const source = await readFile(new URL('./full-demo.js', import.meta.url), 'utf8');
  for (const name of ['saveLocalCustomerProfile', 'deleteLocalCustomerProfile', 'saveLocalPolicyholderForm', 'changeLocalPolicyholder']) {
    const start = source.indexOf(`async function ${name}(`);
    const end = source.indexOf('\n}', start + 1);
    const body = source.slice(start, end);
    assert.notEqual(body, '', `${name} should exist`);
    assert.ok(body.includes('reconcileCustomerRelationMutation({expectedAgencyId:agencyId'), `${name} reconciles after its confirmed API write`);
    assert.doesNotMatch(body, /if\(!isCurrent\(\)\)return;[^\n]*reconcileCustomerRelationMutation/, `${name} does not discard the committed write before invalidating views`);
  }
  const deletion = source.match(/async function deleteLocalCustomerProfile\([\s\S]*?\n\}/)?.[0] ?? '';
  assert.match(deletion, /affectsClientDirectory:true,deletedClient:true/);
  const successfulDelete = deletion.slice(deletion.indexOf('try{'), deletion.indexOf('catch(error)'));
  assert.doesNotMatch(successfulDelete, /await loadLocalCustomerTab\('profile'\)/, 'a deleted profile is not re-requested after its selection is reset');
  const invalidator = source.match(/function invalidateLocalCustomerEntityMutationReadModels\([\s\S]*?\n\}/)?.[0] ?? '';
  assert.match(invalidator, /if\(affectsClientDirectory\)\{localClientDirectoryRequestSequence\+\+;Object\.assign\(localClientDirectory/);
  assert.match(invalidator, /if\(deletedClient&&sameClient\)\{localCustomerWorkspace\.clientId=LOCAL_CUSTOMER_ID/);
  assert.match(invalidator, /if\(affectsPolicyholders&&localApiHasCapability\('clients\.read'\)&&localApiHasCapability\('claims\.write'\)\)void refreshStaffClaimCreatePolicyholders\(clientId\)/);
  assert.match(invalidator, /if\(affectsClaims\)invalidateCustomerClaimReadModels\(\{reload:false\}\)/);
});
