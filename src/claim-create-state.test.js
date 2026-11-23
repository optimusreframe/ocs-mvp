import assert from 'node:assert/strict';
import { test } from 'node:test';
import { activePoliciesForClaimProperty, selectedClaimPolicyForProperty, selectedClaimPropertyRegion } from './claim-create-state.js';

test('claim policy choices include only active policies attached to the selected property', () => {
  const policies = [
    { id: 'policy-a', propertyId: 'property-a', status: 'active' },
    { id: 'policy-b', propertyId: 'property-b', status: 'active' },
    { id: 'policy-archived', propertyId: 'property-a', status: 'archived' },
  ];
  assert.deepEqual(activePoliciesForClaimProperty(policies, 'property-a'), [policies[0]]);
  assert.deepEqual(activePoliciesForClaimProperty(policies, ''), []);
  assert.deepEqual(activePoliciesForClaimProperty(null, 'property-a'), []);
});

test('changing claim property clears a policy that belongs to another property', () => {
  const policies = [
    { id: 'policy-a', propertyId: 'property-a', status: 'active' },
    { id: 'policy-b', propertyId: 'property-b', status: 'active' },
    { id: 'policy-archived', propertyId: 'property-a', status: 'archived' },
  ];
  assert.equal(selectedClaimPolicyForProperty(policies, 'property-a', 'policy-a'), 'policy-a');
  assert.equal(selectedClaimPolicyForProperty(policies, 'property-b', 'policy-a'), '');
  assert.equal(selectedClaimPolicyForProperty(policies, 'property-a', 'policy-archived'), '');
});

test('claim region follows the selected active property, including after a page is appended', () => {
  const properties = [
    { id: 'first', region: 'FL', status: 'active' },
    { id: 'selected', region: 'ga', status: 'active' },
    { id: 'archived', region: 'TX', status: 'archived' },
  ];
  assert.equal(selectedClaimPropertyRegion(properties, 'selected'), 'GA');
  assert.equal(selectedClaimPropertyRegion(properties, 'archived'), 'FL');
  assert.equal(selectedClaimPropertyRegion(properties, 'missing'), 'FL');
  assert.equal(selectedClaimPropertyRegion(null, 'selected', 'NY'), 'NY');
});
