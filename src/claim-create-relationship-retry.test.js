import test from 'node:test';
import assert from 'node:assert/strict';
import { prepareClaimCreateClientRetry, prepareClaimCreateRelationshipRetry, prepareClaimCreateRetry, prepareWelcomeTemplateRetry, restoreClaimCreateRelationshipForm } from './claim-create-relationship-retry.js';

test('relationship retries retain one key per write while agency, client, kind, and values stay the same', () => {
  let sequence = 0;
  const makeId = () => `retry-key-${++sequence}`;
  const input = { agencyId: 'agency-a', clientId: 'client-a', kind: 'property', values: { addressLine1: '123 Demo St', city: 'Orlando', mortgageLenderName: 'Demo Bank' }, makeId };
  const first = prepareClaimCreateRelationshipRetry(null, input);
  const retry = prepareClaimCreateRelationshipRetry(first, input);
  assert.equal(retry, first);
  assert.equal(first.primaryKey, 'retry-key-1');
  assert.equal(first.mortgageKey, 'retry-key-2');
  assert.equal(sequence, 2);
});

test('editing the form or switching its tenant/client rotates the idempotency keys', () => {
  let sequence = 0;
  const makeId = () => `retry-key-${++sequence}`;
  const first = prepareClaimCreateRelationshipRetry(null, { agencyId: 'agency-a', clientId: 'client-a', kind: 'property', values: { addressLine1: '123 Demo St' }, makeId });
  for (const change of [
    { values: { addressLine1: '124 Demo St' } },
    { agencyId: 'agency-b' },
    { clientId: 'client-b' },
    { kind: 'policyholder' },
  ]) {
    const updated = prepareClaimCreateRelationshipRetry(first, { agencyId: 'agency-a', clientId: 'client-a', kind: 'property', values: { addressLine1: '123 Demo St' }, makeId, ...change });
    assert.notEqual(updated.primaryKey, first.primaryKey);
  }
});

test('property and mortgage retry keys are separate and the draft contains no persistence behavior', () => {
  const draft = prepareClaimCreateRelationshipRetry(null, { agencyId: 'agency-a', clientId: 'client-a', kind: 'property', values: { addressLine1: 'Synthetic' }, makeId: (() => { let i = 0; return () => `key-${++i}`; })() });
  assert.notEqual(draft.primaryKey, draft.mortgageKey);
  assert.equal(Object.hasOwn(draft, 'storage'), false);
  assert.equal(Object.hasOwn(draft, 'localStorage'), false);
});

test('retry form restoration only writes values named in the captured local draft', () => {
  const controls = [{ name: 'addressLine1', value: '' }, { name: 'city', value: 'preserve' }, { name: 'password', value: 'untouched' }];
  const form = { querySelectorAll: () => controls };
  restoreClaimCreateRelationshipForm(form, { values: { addressLine1: '123 Demo St', mortgageLenderName: 'Synthetic Bank' } });
  assert.equal(controls[0].value, '123 Demo St');
  assert.equal(controls[1].value, 'preserve');
  assert.equal(controls[2].value, 'untouched');
});

test('claim creation retries reuse their idempotency key only for the same agency and exact payload', () => {
  let sequence = 0;
  const makeId = () => `claim-key-${++sequence}`;
  const values = { clientId: 'client-a', propertyId: 'property-a', policyholderIds: ['holder-a'], lossType: 'water', lossDate: '2026-10-01', region: 'FL' };
  const first = prepareClaimCreateRetry(null, { agencyId: 'agency-a', values, makeId });
  assert.equal(prepareClaimCreateRetry(first, { agencyId: 'agency-a', values, makeId }), first);
  assert.equal(first.idempotencyKey, 'claim-key-1');
  assert.notEqual(prepareClaimCreateRetry(first, { agencyId: 'agency-a', values: { ...values, lossDate: '2026-10-02' }, makeId }).idempotencyKey, first.idempotencyKey);
  assert.notEqual(prepareClaimCreateRetry(first, { agencyId: 'agency-b', values, makeId }).idempotencyKey, first.idempotencyKey);
  assert.equal(sequence, 3);
});

test('client creation retry is stable only for the same agency, actor, role, and exact payload', () => {
  let sequence = 0;
  const makeId = () => `client-key-${++sequence}`;
  const input = { agencyId: 'agency-a', actorId: 'actor-a', role: 'Adjuster', values: { displayName: 'Demo Client', email: 'demo@example.test', phone: null }, makeId };
  const first = prepareClaimCreateClientRetry(null, input);
  assert.equal(prepareClaimCreateClientRetry(first, input), first);
  assert.equal(first.idempotencyKey, 'client-key-1');
  for (const change of [
    { agencyId: 'agency-b' },
    { actorId: 'actor-b' },
    { role: 'Assistant' },
    { values: { ...input.values, phone: '+15555550101' } },
  ]) {
    assert.notEqual(prepareClaimCreateClientRetry(first, { ...input, ...change, makeId }).idempotencyKey, first.idempotencyKey);
  }
  assert.equal(sequence, 5);
  assert.equal(Object.hasOwn(first, 'localStorage'), false);
});

test('welcome template retry is stable only for the same agency, actor, role, version, and bilingual payload', () => {
  let sequence = 0;
  const makeId = () => `welcome-key-${++sequence}`;
  const input = { agencyId: 'agency-a', actorId: 'member-a', role: 'agency_admin', version: 4, payload: { subject: 'Welcome', body: 'Hello', subjectEs: 'Bienvenido', bodyEs: 'Hola' }, makeId };
  const first = prepareWelcomeTemplateRetry(null, input);
  assert.equal(prepareWelcomeTemplateRetry(first, input), first);
  assert.equal(first.idempotencyKey, 'welcome-key-1');
  for (const change of [
    { agencyId: 'agency-b' },
    { actorId: 'member-b' },
    { role: 'adjuster' },
    { version: 5 },
    { payload: { ...input.payload, bodyEs: 'Hola actualizado' } },
  ]) assert.notEqual(prepareWelcomeTemplateRetry(first, { ...input, ...change, makeId }).idempotencyKey, first.idempotencyKey);
  assert.equal(sequence, 6);
});
