import { test } from 'node:test';
import assert from 'node:assert/strict';
import { canAccessCustomerTab, canArchiveCustomerEntity, canReadCustomerPolicyDocuments, customerClientAvailability, customerTabAccessReason, customerTabRequiredCapabilities } from './customer-tab-permissions.js';

test('Customer 360 selected-client reads wait for the current actor directory and fail closed when out of scope', () => {
  const directory = { actor: 'adjuster-a', busy: false, error: '', items: [{ id: 'client-a' }] };

  assert.equal(customerClientAvailability('adjuster-a', 'client-a', directory), 'available');
  assert.equal(customerClientAvailability('assistant-b', 'client-a', directory), 'loading');
  directory.busy = true;
  assert.equal(customerClientAvailability('adjuster-a', 'client-a', directory), 'loading');
  directory.busy = false;
  assert.equal(customerClientAvailability('adjuster-a', 'client-b', directory), 'empty');
  directory.error = 'API unavailable';
  assert.equal(customerClientAvailability('adjuster-a', 'client-a', directory), 'error');
});

test('Customer 360 policy documents require both client and document read capabilities', () => {
  const capabilities = new Set(['clients.read', 'documents.read']);
  const has = (capability) => capabilities.has(capability);

  assert.equal(canReadCustomerPolicyDocuments(has), true);
  capabilities.delete('documents.read');
  assert.equal(canReadCustomerPolicyDocuments(has), false);
  capabilities.add('documents.read');
  capabilities.delete('clients.read');
  assert.equal(canReadCustomerPolicyDocuments(has), false);
});

test('Customer 360 documents tab requires both client and document read permissions', () => {
  const capabilities = new Set(['clients.read', 'documents.read']);
  const has = (capability) => capabilities.has(capability);
  assert.equal(canAccessCustomerTab('documents', has, null), true);
  capabilities.delete('clients.read');
  assert.equal(canAccessCustomerTab('documents', has, null), false);
  assert.match(customerTabAccessReason('documents', has, null), /clients.read/);
  capabilities.add('clients.read');
  capabilities.delete('documents.read');
  assert.equal(canAccessCustomerTab('documents', has, null), false);
  assert.match(customerTabAccessReason('documents', has, null), /documents.read/);
});

test('Customer 360 archive and restore mutations require a supported entity and current write capability', () => {
  const capabilities = new Set(['clients.write']);
  const has = (capability) => capabilities.has(capability);

  assert.equal(canArchiveCustomerEntity('properties', has), true);
  assert.equal(canArchiveCustomerEntity('policies', has), true);
  assert.equal(canArchiveCustomerEntity('claims', has), false);
  capabilities.delete('clients.write');
  assert.equal(canArchiveCustomerEntity('properties', has), false);
  assert.equal(canArchiveCustomerEntity('policies', has), false);
});

test('Customer 360 mortgage visibility requires both client capability and agency access policy', () => {
  const capabilities = new Set(['clients.read']);
  const has = (capability) => capabilities.has(capability);

  assert.deepEqual(customerTabRequiredCapabilities('mortgages'), ['clients.read']);
  assert.equal(canAccessCustomerTab('mortgages', has, null), false);
  assert.match(customerTabAccessReason('mortgages', has, null, 'loading'), /No se pudo verificar/);
  assert.equal(canAccessCustomerTab('mortgages', has, { mortgageVisibility: 'hidden' }), false);
  assert.match(customerTabAccessReason('mortgages', has, { mortgageVisibility: 'hidden' }), /Hipotecas ocultas/);
  assert.equal(canAccessCustomerTab('mortgages', has, { mortgageVisibility: 'visible' }), true);

  capabilities.delete('clients.read');
  assert.equal(canAccessCustomerTab('mortgages', has, { mortgageVisibility: 'visible' }), false);
  assert.match(customerTabAccessReason('mortgages', has, { mortgageVisibility: 'visible' }), /clients.read/);
});

test('Customer 360 tabs retain their independent read capability requirements', () => {
  const capabilities = new Set(['claims.read', 'activity.read', 'notes.read']);
  const has = (capability) => capabilities.has(capability);

  assert.equal(canAccessCustomerTab('activity', has, null), true);
  assert.equal(canAccessCustomerTab('notes', has, null), true);
  assert.equal(canAccessCustomerTab('properties', has, null), false);
  assert.equal(canAccessCustomerTab('unknown', has, null), false);
  capabilities.delete('claims.read');
  assert.equal(canAccessCustomerTab('activity', has, null), false);
});

test('Customer 360 capability metadata cannot mutate the access policy', () => {
  const capabilities = new Set(['clients.read', 'documents.read']);
  const has = (capability) => capabilities.has(capability);
  const exposedRequirements = customerTabRequiredCapabilities('documents');

  exposedRequirements.splice(0, exposedRequirements.length);
  assert.deepEqual(customerTabRequiredCapabilities('documents'), ['clients.read', 'documents.read']);
  assert.equal(canAccessCustomerTab('documents', has, null), true);
  capabilities.delete('documents.read');
  assert.equal(canAccessCustomerTab('documents', has, null), false);
});

test('Customer360 direct tasks require client and task read without implicit claim access',()=>{
  const capabilities=new Set(['clients.read','tasks.read']);const has=capability=>capabilities.has(capability);
  assert.deepEqual(customerTabRequiredCapabilities('tasks'),['clients.read','tasks.read']);assert.equal(canAccessCustomerTab('tasks',has),true);
  capabilities.delete('tasks.read');assert.equal(canAccessCustomerTab('tasks',has),false);capabilities.add('tasks.read');capabilities.delete('clients.read');assert.equal(canAccessCustomerTab('tasks',has),false);
});
