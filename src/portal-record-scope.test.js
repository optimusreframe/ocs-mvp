import { test } from 'node:test';
import assert from 'node:assert/strict';
import { portalRecordScope } from './portal-record-scope.js';

const events = [
  { id: 'event-customer', relatedClaim: 'OCS-26-01482' },
  { id: 'event-other', relatedClaim: 'OCS-26-01477' },
];
const tickets = [
  { id: 'customer-own', origin: 'customer_portal', relatedClaim: 'OCS-26-01482' },
  { id: 'customer-other', origin: 'customer_portal', relatedClaim: 'OCS-26-01477' },
  { id: 'partner-own', origin: 'mitigation_portal', relatedClaim: 'OCS-26-01422' },
  { id: 'partner-unshared', origin: 'mitigation_portal', relatedClaim: 'OCS-26-09999' },
  { id: 'internal', origin: 'agency', relatedClaim: 'OCS-26-01482' },
];

test('customer portal only receives events and help requests for its current claim', () => {
  const scope = portalRecordScope('Customer', 'OCS-26-01482', events, tickets);
  assert.deepEqual(scope.portalEvents.map(({ id }) => id), ['event-customer']);
  assert.deepEqual(scope.supportTickets.map(({ id }) => id), ['customer-own']);
  assert.deepEqual(scope.mitigationTickets, []);
});

test('mitigation portal only receives partner requests for its explicitly shared claims', () => {
  const scope = portalRecordScope('Mitigation', 'OCS-26-01482', events, tickets);
  assert.deepEqual(scope.portalEvents, []);
  assert.deepEqual(scope.supportTickets.map(({ id }) => id), ['partner-own']);
  assert.deepEqual(scope.mitigationTickets.map(({ id }) => id), ['partner-own']);
});

test('agency perspectives get only current-customer portal preview plus partner-scoped preview', () => {
  const scope = portalRecordScope('Admin', 'OCS-26-01482', events, tickets);
  assert.deepEqual(scope.portalEvents.map(({ id }) => id), ['event-customer']);
  assert.deepEqual(scope.supportTickets.map(({ id }) => id), ['customer-own']);
  assert.deepEqual(scope.mitigationTickets.map(({ id }) => id), ['partner-own']);
});

test('adjuster and assistant perspectives do not inherit mitigation partner records', () => {
  for (const role of ['Adjuster', 'Assistant']) {
    const scope = portalRecordScope(role, 'OCS-26-01482', events, tickets);
    assert.deepEqual(scope.portalEvents.map(({ id }) => id), ['event-customer']);
    assert.deepEqual(scope.supportTickets.map(({ id }) => id), ['customer-own']);
    assert.deepEqual(scope.mitigationTickets, []);
  }
});

test('accounting, platform admin, and unknown roles fail closed for portal records', () => {
  for (const role of ['Accounting', 'Superadmin', 'Unknown']) {
    assert.deepEqual(portalRecordScope(role, 'OCS-26-01482', events, tickets), {
      portalEvents: [], supportTickets: [], mitigationTickets: [],
    });
  }
});

test('missing current customer claim fails closed for customer-visible records', () => {
  const scope = portalRecordScope('Customer', '', events, tickets);
  assert.deepEqual(scope.portalEvents, []);
  assert.deepEqual(scope.supportTickets, []);
});

test('an empty current claim never matches unassociated customer records', () => {
  const unassociatedEvents = [{ id: 'unassociated-event' }];
  const unassociatedTickets = [{ id: 'unassociated-ticket', origin: 'customer_portal', relatedClaim: '' }];
  for (const role of ['Customer', 'Admin']) {
    const scope = portalRecordScope(role, '', unassociatedEvents, unassociatedTickets);
    assert.deepEqual(scope.portalEvents, []);
    assert.deepEqual(scope.supportTickets, []);
  }
});
