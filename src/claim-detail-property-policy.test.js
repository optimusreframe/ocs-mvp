import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import { canAccessClaimDetail, claimDetailReadCapabilities } from './claim-detail-permissions.js';
import { claimPropertyPolicyBelongsToClaim } from './claim-detail-response-scope.js';

const source = await readFile(new URL('./full-demo.js', import.meta.url), 'utf8');
const loader = source.match(/async function loadLocalClaimLinkedDetail\(claimId,tab,append=false\)\{[\s\S]*?\n\}/)?.[0] ?? '';
const renderer = source.match(/function renderLocalClaimLinkedDetails\(claim\)\{[\s\S]*?\nfunction createLocalClaimLinkedForm/)?.[0] ?? '';
const claim = { id: 'claim-demo-a', clientId: 'client-demo-a', propertyId: 'property-demo-a', policyId: 'policy-demo-a' };
const property = { id: claim.propertyId, clientId: claim.clientId, addressLine1: '100 Demo Ave', city: 'Demo City', region: 'FL', postalCode: '00000' };
const policy = { id: claim.policyId, clientId: claim.clientId, propertyId: claim.propertyId, carrierName: 'Synthetic Carrier' };

test('claim property and policy tab requires clients.read', () => {
  assert.deepEqual(claimDetailReadCapabilities('propertyPolicy'), ['clients.read']);
  assert.equal(canAccessClaimDetail('propertyPolicy', (capability) => capability === 'clients.read'), true);
  assert.equal(canAccessClaimDetail('propertyPolicy', () => false), false);
});

test('claim relationship projection rejects stale or mismatched property and policy links', () => {
  assert.equal(claimPropertyPolicyBelongsToClaim({ property, policy }, claim), true);
  assert.equal(claimPropertyPolicyBelongsToClaim({ property: { ...property, id: 'property-demo-b' }, policy }, claim), false);
  assert.equal(claimPropertyPolicyBelongsToClaim({ property: { ...property, clientId: 'client-demo-b' }, policy }, claim), false);
  assert.equal(claimPropertyPolicyBelongsToClaim({ property, policy: { ...policy, propertyId: 'property-demo-b' } }, claim), false);
  assert.equal(claimPropertyPolicyBelongsToClaim({ property, policy: null }, claim), false);
  assert.equal(claimPropertyPolicyBelongsToClaim({ property, policy: null }, { ...claim, policyId: null }), true);
});

test('claim dossier loads property and policy by ID and renders linked, read-only details', () => {
  assert.match(source, /\['propertyPolicy','Propiedad y póliza'\]/);
  assert.match(loader, /`\/v1\/properties\/\$\{encodeURIComponent\(claimRecord\.propertyId\)\}`/);
  assert.match(loader, /`\/v1\/policies\/\$\{encodeURIComponent\(claimRecord\.policyId\)\}`/);
  assert.match(loader, /claimPropertyPolicyBelongsToClaim\(body,claimRecord\)/);
  assert.match(renderer, /detail\.tab==='propertyPolicy'[\s\S]*?property\.addressLine1[\s\S]*?policy\.carrierName[\s\S]*?póliza vinculada/i);
  assert.doesNotMatch(renderer, /propertyPolicy[\s\S]*?createLocalCustomerEntityForm/);
});

test('claim detail context validation fails closed without an unhandled rejection', () => {
  assert.match(loader, /let operation;try\{operation=beginCustomerClaimDetailOperation\([\s\S]*?catch\{const message='No se pudo validar el contexto del claim[\s\S]*?detail\.data\[tab\]=\{error:message\}[\s\S]*?renderLocalCustomerWorkspace\(\);return\}/);
});
