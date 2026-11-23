import assert from 'node:assert/strict';
import test from 'node:test';
import { createCustomerEntityCreateAttemptStore } from './customer-entity-create-attempt.js';

test('customer entity attempts reuse keys for canonical same-scope payloads', () => {
  let sequence = 0;
  const attempts = createCustomerEntityCreateAttemptStore({ createKey: () => `customer-key-${++sequence}` });
  assert.equal(attempts.get({ agencyId: 'agency-a', actor: 'actor-a', kind: 'property' }, { clientId: 'client-a', city: 'Miami', address: '10 Demo St' }), 'customer-key-1');
  assert.equal(attempts.get({ kind: 'property', actor: 'actor-a', agencyId: 'agency-a' }, { address: '10 Demo St', city: 'Miami', clientId: 'client-a' }), 'customer-key-1');
  assert.equal(sequence, 1);
});

test('actor, agency, entity, client, or content changes cannot share a create attempt', () => {
  let sequence = 0;
  const attempts = createCustomerEntityCreateAttemptStore({ createKey: () => `customer-key-${++sequence}` });
  const scope = { agencyId: 'agency-a', actor: 'actor-a', clientId: 'client-a', kind: 'property' };
  const payload = { address: '10 Demo St' };
  const first = attempts.get(scope, payload);
  for (const changedScope of [
    { ...scope, agencyId: 'agency-b' },
    { ...scope, actor: 'actor-b' },
    { ...scope, clientId: 'client-b' },
    { ...scope, kind: 'policy' },
  ]) assert.notEqual(attempts.get(changedScope, payload), first);
  assert.notEqual(attempts.get(scope, { address: '11 Demo St' }), first);
  assert.equal(attempts.get(scope, payload), first, 'returning to an ambiguous draft in the same scope keeps its key');
});

test('successful entity create clears only that exact attempt and session reset clears the rest', () => {
  let sequence = 0;
  const attempts = createCustomerEntityCreateAttemptStore({ createKey: () => `customer-key-${++sequence}` });
  const scope = { agencyId: 'agency-a', actor: 'actor-a', clientId: 'client-a', kind: 'claim' };
  const payload = { propertyId: 'property-a', lossDate: '2026-11-06' };
  const key = attempts.get(scope, payload);
  attempts.get(scope, { ...payload, lossDate: '2026-11-05' });
  attempts.clear(scope, payload);
  assert.notEqual(attempts.get(scope, payload), key);
  attempts.clearAll();
  assert.equal(attempts.get(scope, { ...payload, lossDate: '2026-11-05' }), 'customer-key-4');
});
