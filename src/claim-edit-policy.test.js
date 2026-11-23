import test from 'node:test';
import assert from 'node:assert/strict';
import { claimEditPayload, claimEditPolicyOptions, claimEditPolicyholderOptions, validateClaimEditChoices } from './claim-edit-policy.js';

const claim = {
  id: 'claim-demo',
  propertyId: 'property-a',
  policyId: 'policy-current',
};

test('claim edit lists only active policies for its property and preserves a current legacy link', () => {
  const options = claimEditPolicyOptions(claim, [
    { id: 'policy-current', propertyId: 'property-a', carrierName: 'Carrier A', status: 'archived' },
    { id: 'policy-active', propertyId: 'property-a', carrierName: 'Carrier B', status: 'active' },
    { id: 'policy-other-property', propertyId: 'property-b', carrierName: 'Carrier C', status: 'active' },
  ]);

  assert.deepEqual(options.map(({ id, current }) => ({ id, current })), [
    { id: 'policy-current', current: true },
    { id: 'policy-active', current: false },
  ]);
});

test('claim edit omits an unchanged policy and sends only a changed association', () => {
  const shared = { lossType: 'wind', lossDate: '2026-10-25', region: ' fl ' };
  assert.deepEqual(claimEditPayload({ ...shared, policyId: 'policy-current' }, 'policy-current'), {
    lossType: 'wind', lossDate: '2026-10-25', region: 'FL',
  });
  assert.deepEqual(claimEditPayload({ ...shared, policyId: 'policy-next' }, 'policy-current'), {
    lossType: 'wind', lossDate: '2026-10-25', region: 'FL', policyId: 'policy-next',
  });
  assert.deepEqual(claimEditPayload({ ...shared, policyId: '' }, 'policy-current'), {
    lossType: 'wind', lossDate: '2026-10-25', region: 'FL', policyId: null,
  });
});

test('claim edit lists active policyholders and preserves existing archived links', () => {
  const claim = { policyholderIds: ['holder-a', 'holder-archived'] };
  assert.deepEqual(claimEditPolicyholderOptions(claim, [
    { id: 'holder-a', displayName: 'Synthetic Person A', status: 'active' },
    { id: 'holder-b', displayName: 'Synthetic Person B', status: 'active' },
    { id: 'holder-archived', displayName: 'Synthetic Person Archived', status: 'archived' },
    { id: 'holder-deleted', displayName: 'Synthetic Person Deleted', status: 'deleted' },
  ]).map(({ id, status, current }) => ({ id, status, current })), [
    { id: 'holder-a', status: 'active', current: true },
    { id: 'holder-b', status: 'active', current: false },
    { id: 'holder-archived', status: 'archived', current: true },
  ]);
});

test('claim edit only sends a valid changed policyholder set', () => {
  const base = { lossType: 'wind', lossDate: '2026-10-25', region: 'FL', policyId: '' };
  assert.equal(Object.hasOwn(claimEditPayload({ ...base, policyholderIds: ['holder-a'], currentPolicyholderIds: ['holder-a'] }), 'policyholderIds'), false);
  assert.deepEqual(claimEditPayload({ ...base, policyholderIds: ['holder-b', 'holder-b'], currentPolicyholderIds: ['holder-a'] }), {
    lossType: 'wind', lossDate: '2026-10-25', region: 'FL', policyholderIds: ['holder-b'],
  });
  assert.equal(Object.hasOwn(claimEditPayload({ ...base, policyholderIds: [], currentPolicyholderIds: ['holder-a'] }), 'policyholderIds'), false);
});

test('claim edit choices validate client scope, requested state, and unique records before opening', () => {
  const choices=validateClaimEditChoices('client-a',{
    policies:[{id:'policy-a',clientId:'client-a',status:'active'}],
    activePolicyholders:[{id:'holder-a',clientId:'client-a',status:'active'}],
    archivedPolicyholders:[{id:'holder-archived',clientId:'client-a',status:'archived'}],
  });
  assert.deepEqual(choices.policies.map((item)=>item.id),['policy-a']);
  assert.deepEqual(choices.policyholders.map((item)=>item.id),['holder-a','holder-archived']);
  assert.throws(()=>validateClaimEditChoices('client-a',{
    policies:[{id:'policy-b',clientId:'client-b',status:'active'}],
    activePolicyholders:[],archivedPolicyholders:[],
  }),/pólizas activas.*no se abrió/);
  assert.throws(()=>validateClaimEditChoices('client-a',{
    policies:[],activePolicyholders:[{id:'holder-b',clientId:'client-b',status:'active'}],archivedPolicyholders:[],
  }),/policyholders.*no se abrió/);
  assert.throws(()=>validateClaimEditChoices('client-a',{
    policies:[{id:'policy-archived',clientId:'client-a',status:'archived'}],activePolicyholders:[],archivedPolicyholders:[],
  }),/pólizas activas.*no se abrió/);
  assert.throws(()=>validateClaimEditChoices('client-a',{
    policies:[{clientId:'client-a',status:'active'}],activePolicyholders:[],archivedPolicyholders:[],
  }),/pólizas activas.*no se abrió/);
  assert.throws(()=>validateClaimEditChoices('client-a',{
    policies:[],activePolicyholders:[{id:'holder-a',clientId:'client-a',status:'active'}],archivedPolicyholders:[{id:'holder-a',clientId:'client-a',status:'archived'}],
  }),/repetidos o inválidos/);
});
