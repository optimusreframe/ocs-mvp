import test from 'node:test';
import assert from 'node:assert/strict';
import { clearFinanceMirrorForAgencyChange, clearFinanceMirrorForDeniedAccess } from './local-finance-access.js';

test('denied finance access clears all cached source and claim data and invalidates pending requests', () => {
  const mirror = {
    actor: 'admin-a', request: 4, contextRevision: 2, items: [{ id: 'row-1' }], nextCursor: 'next',
    summary: { total: 3, carrierPaymentsCents: 845000, matchedCount: 2, reviewCount: 1 },
    loading: true, pageError: 'old error', loaded: true,
    claims: [{ id: 'claim-1' }], claimsLoaded: true, editing: 'row-1', error: '',
    pendingAnnotationAttempt: { idempotencyKey: 'pending-key' }, pendingAnnotationUncertain: true
  };
  clearFinanceMirrorForDeniedAccess(mirror, 'assistant-a', 'Assistant');
  assert.deepEqual(mirror, {
    actor: 'assistant-a', request: 5, contextRevision: 3, items: [], nextCursor: null,
    summary: { total: 0, carrierPaymentsCents: 0, matchedCount: 0, reviewCount: 0 },
    loading: false, pageError: '', loaded: false, claims: [], claimsLoaded: false,
    editing: null, error: 'La perspectiva Assistant no tiene permiso para leer el mirror financiero. Cambia a Accounting para esta vista demo.',
    pendingAnnotationAttempt: null, pendingAnnotationUncertain: false
  });
});

test('agency change clears the previous tenant projection, claim choices, and pending annotation', () => {
  const mirror = {
    actor: 'admin-a', agencyId: 'agency-a', request: 8, contextRevision: 5, mode: 'api',
    items: [{ id: 'row-a' }], demoFilteredItems: [{ id: 'row-a' }], nextCursor: 'next',
    summary: { total: 2, carrierPaymentsCents: 100, matchedCount: 1, reviewCount: 1 },
    loading: true, error: '', pageError: 'old page', loaded: true,
    claims: [{ id: 'claim-a' }], claimsLoaded: true, editing: 'row-a',
    pendingAnnotationAttempt: { idempotencyKey: 'pending-a' }, pendingAnnotationUncertain: true,
  };

  clearFinanceMirrorForAgencyChange(mirror, 'agency-b');

  assert.equal(mirror.agencyId, 'agency-b');
  assert.equal(mirror.request, 9, 'pending reads are superseded');
  assert.equal(mirror.contextRevision, 6, 'pending writes cannot become current again after an A → B → A switch');
  assert.deepEqual(mirror.items, []);
  assert.deepEqual(mirror.demoFilteredItems, []);
  assert.deepEqual(mirror.claims, []);
  assert.equal(mirror.pendingAnnotationAttempt, null);
  assert.equal(mirror.pendingAnnotationUncertain, false);
  assert.equal(mirror.loaded, false);
  assert.equal(mirror.loading, false);
});
