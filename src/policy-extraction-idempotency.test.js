import assert from 'node:assert/strict';
import test from 'node:test';
import { createPolicyExtractionIdempotencyStore } from './policy-extraction-idempotency.js';

const scope = { agencyId: 'agency-a', actorId: 'actor-a', role: 'Admin', clientId: 'client-a', documentId: 'document-a' };

test('policy extraction retries reuse a key even when browser storage is denied', () => {
  let sequence = 0;
  const store = createPolicyExtractionIdempotencyStore({ createKey: () => `extraction-key-${++sequence}` });
  const deniedStorage = { getItem() { throw new Error('blocked'); }, setItem() { throw new Error('blocked'); } };
  assert.equal(store.get(scope, deniedStorage), 'extraction-key-1');
  assert.equal(store.get(scope, deniedStorage), 'extraction-key-1');
  assert.equal(sequence, 1);
});

test('policy extraction keys are isolated by tenant, actor, role, client, and document', () => {
  let sequence = 0;
  const store = createPolicyExtractionIdempotencyStore({ createKey: () => `extraction-key-${++sequence}` });
  const first = store.get(scope);
  for (const changed of [
    { ...scope, agencyId: 'agency-b' },
    { ...scope, actorId: 'actor-b' },
    { ...scope, role: 'Adjuster' },
    { ...scope, clientId: 'client-b' },
    { ...scope, documentId: 'document-b' },
  ]) assert.notEqual(store.get(changed), first);
});

test('successful policy extraction clears the retry key from memory and storage', () => {
  let sequence = 0;
  const entries = new Map();
  const storage = { getItem: key => entries.get(key) ?? null, setItem: (key, value) => entries.set(key, value), removeItem: key => entries.delete(key) };
  const store = createPolicyExtractionIdempotencyStore({ createKey: () => `extraction-key-${++sequence}` });
  assert.equal(store.get(scope, storage), 'extraction-key-1');
  store.clear(scope, storage);
  assert.equal(entries.size, 0);
  assert.equal(store.get(scope, storage), 'extraction-key-2');
});
