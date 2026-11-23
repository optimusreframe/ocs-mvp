import assert from 'node:assert/strict';
import { test } from 'node:test';
import { claimsForClient, synchronizeClientClaimSnapshots, unlinkDeletedClientClaims } from './client-claim-links.js';

test('client claim lookup returns only claims linked by stable client ID', () => {
  const claims = [
    { id: 'c1', clientId: 'client-a', customer: 'Old name' },
    { id: 'c2', clientId: 'client-b', customer: 'Same visible name' },
    { id: 'c3', clientId: '', customer: 'Old name' },
  ];
  assert.deepEqual(claimsForClient(claims, 'client-a').map((claim) => claim.id), ['c1']);
  assert.deepEqual(claimsForClient(claims, '').map((claim) => claim.id), []);
});

test('client profile edits update only claims linked by client ID', () => {
  const claims = [
    { id: 'c1', clientId: 'client-a', customer: 'Old name', email: 'old@example.invalid' },
    { id: 'c2', clientId: 'client-b', customer: 'Keep this snapshot', email: '' },
    { id: 'c3', clientId: '', customer: 'Same old name', email: '' },
  ];
  const updated = synchronizeClientClaimSnapshots(claims, { id: 'client-a', name: 'New name', email: 'new@example.invalid', updatedAt: 'now' });
  assert.deepEqual(updated[0], { id: 'c1', clientId: 'client-a', customer: 'New name', email: 'new@example.invalid', updatedAt: 'now' });
  assert.deepEqual(updated.slice(1), claims.slice(1));
});

test('deleting a client unlinks its claims but preserves their synthetic customer snapshot', () => {
  const claims = [
    { id: 'c1', clientId: 'client-a', customer: 'Demo customer', ocsId: 'OCS-DEMO-1' },
    { id: 'c2', clientId: 'client-b', customer: 'Other customer', ocsId: 'OCS-DEMO-2' },
  ];
  const updated = unlinkDeletedClientClaims(claims, 'client-a', 'now');
  assert.deepEqual(updated[0], { id: 'c1', clientId: '', customer: 'Demo customer', ocsId: 'OCS-DEMO-1', clientLinkStatus: 'Cliente eliminado · referencia ficticia conservada', updatedAt: 'now' });
  assert.deepEqual(updated[1], claims[1]);
});
