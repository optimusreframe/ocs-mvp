import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, resolve } from 'node:path';
import { OFFLINE_CUSTOMER_TABS, normalizeOfflineCustomerCollections, offlineCustomerRecords } from './customer-offline-dossier.js';

const fullDemo = readFileSync(resolve(dirname(fileURLToPath(import.meta.url)), 'full-demo.js'), 'utf8')+'\n'+readFileSync(resolve(dirname(fileURLToPath(import.meta.url)), 'customer-workspace-view.js'), 'utf8');

test('offline Customer 360 is split into an on-demand chunk with visible loading and retry states', () => {
  assert.match(fullDemo, /import\('\.\/customer-workspace-view\.js'\)/);
  assert.match(fullDemo, /data-customer-workspace-loading/);
  assert.match(fullDemo, /No se pudo cargar el módulo local de Clientes/);
  assert.match(fullDemo, /textContent='Reintentar'/);
  assert.doesNotMatch(fullDemo, /import \{ renderOfflineCustomerDossier, normalizeOfflineCustomerCollections \} from '\.\/customer-offline-dossier\.js'/);
  assert.match(fullDemo, /offlineCustomerDossierPromise\s*\|\|=\s*import\('\.\/customer-offline-dossier\.js'\)/);
  assert.match(fullDemo, /Cargando el Customer 360 demo local/);
  assert.match(fullDemo, /No se pudo cargar Customer 360 demo/);
  assert.match(fullDemo, /loadOfflineCustomerDossier\(\)/);
  const customerView = readFileSync(resolve(dirname(fileURLToPath(import.meta.url)), 'customer-workspace-view.js'), 'utf8');
  assert.doesNotMatch(customerView, /offlineCustomerDossier(?:Promise|Module)\s*=/, 'the lazy renderer must not assign to immutable destructured context values');
  assert.match(fullDemo, /const \{renderOfflineCustomerDossier,normalizeOfflineCustomerCollections\}=offlineCustomerDossierModule/);
});

test('offline Customer 360 exposes the complete dossier tab set', () => {
  assert.deepEqual(OFFLINE_CUSTOMER_TABS.map(([key]) => key), ['profile', 'claims', 'properties', 'policies', 'mortgages', 'documents', 'notes', 'activity']);
});

test('offline Customer 360 normalizes missing local collections and selected tab', () => {
  const state = { customer360SelectedTab: 'unknown' };
  normalizeOfflineCustomerCollections(state);
  assert.deepEqual(state.properties, []);
  assert.deepEqual(state.policies, []);
  assert.deepEqual(state.mortgages, []);
  assert.deepEqual(state.documents, []);
  assert.deepEqual(state.customerNotes, []);
  assert.equal(state.customer360SelectedTab, 'profile');
});

test('dossier tabs scope records to the selected client and its linked claims', () => {
  const state = {
    clients: [{ id: 'client-a', name: 'Demo A' }, { id: 'client-b', name: 'Demo B' }],
    claims: [{ id: 'claim-a', ocsId: 'OCS-DEMO-A', clientId: 'client-a' }, { id: 'claim-b', ocsId: 'OCS-DEMO-B', clientId: 'client-b' }],
    properties: [{ id: 'property-a', clientId: 'client-a' }, { id: 'property-b', clientId: 'client-b' }],
    policies: [{ id: 'policy-a', clientId: 'client-a' }],
    mortgages: [{ id: 'mortgage-a', clientId: 'client-a' }],
    customerNotes: [{ id: 'note-a', clientId: 'client-a' }],
    documents: [{ id: 'doc-client', clientId: 'client-a' }, { id: 'doc-claim', claimId: 'claim-a' }, { id: 'doc-ocs', relatedClaim: 'OCS-DEMO-B' }],
    activity: [{ id: 'event-client', itemId: 'client-a' }, { id: 'event-claim', itemId: 'claim-a' }, { id: 'event-child', itemId: 'mortgage-a', clientId: 'client-a' }, { id: 'event-other', itemId: 'claim-b' }],
  };
  assert.deepEqual(offlineCustomerRecords(state, 'client-a', 'profile').map((item) => item.id), ['client-a']);
  assert.deepEqual(offlineCustomerRecords(state, 'client-a', 'claims').map((item) => item.id), ['claim-a']);
  assert.deepEqual(offlineCustomerRecords(state, 'client-a', 'properties').map((item) => item.id), ['property-a']);
  assert.deepEqual(offlineCustomerRecords(state, 'client-a', 'policies').map((item) => item.id), ['policy-a']);
  assert.deepEqual(offlineCustomerRecords(state, 'client-a', 'mortgages').map((item) => item.id), ['mortgage-a']);
  assert.deepEqual(offlineCustomerRecords(state, 'client-a', 'notes').map((item) => item.id), ['note-a']);
  assert.deepEqual(offlineCustomerRecords(state, 'client-a', 'documents').map((item) => item.id), ['doc-client', 'doc-claim']);
  assert.deepEqual(offlineCustomerRecords(state, 'client-a', 'activity').map((item) => item.id), ['event-client', 'event-claim', 'event-child']);
});
