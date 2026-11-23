import assert from 'node:assert/strict';
import test from 'node:test';
import {
  createFinanceAnnotationAttempt,
  financeAnnotationAttemptMatchesRow,
  saveFinanceAnnotation,
} from './finance-annotation-client.js';

const base = {
  actor: 'accounting-a',
  agencyId: 'agency-demo-a',
  sourceRowId: '11111111-1111-4111-8111-111111111111',
  sourceVersion: 'snapshot-v1',
  annotationVersion: 0,
  payload: { sourceVersion: 'snapshot-v1', claimId: null, note: 'Revisar pago', status: 'review' },
};

test('finance annotation retry keeps its idempotency key only for the same actor, tenant, source and exact payload', () => {
  const first = createFinanceAnnotationAttempt({ ...base, createIdempotencyKey: () => 'stable-key' });
  const retry = createFinanceAnnotationAttempt({ ...base, current: first, createIdempotencyKey: () => 'unused-key' });
  assert.equal(retry.idempotencyKey, 'stable-key');
  assert.equal(financeAnnotationAttemptMatchesRow(first, base), true);
  for (const change of [
    { actor: 'accounting-b' },
    { agencyId: 'agency-demo-b' },
    { sourceRowId: '22222222-2222-4222-8222-222222222222' },
    { sourceVersion: 'snapshot-v2', payload: { ...base.payload, sourceVersion: 'snapshot-v2' } },
    { annotationVersion: 1, reviewedAnnotationId: base.sourceRowId },
    { payload: { ...base.payload, note: 'Otra nota' } },
  ]) {
    const changed = { ...base, ...change };
    const next = createFinanceAnnotationAttempt({ ...changed, current: first, createIdempotencyKey: () => 'new-key' });
    assert.equal(next.idempotencyKey, 'new-key');
    assert.equal(financeAnnotationAttemptMatchesRow(first, changed), false);
  }
});

test('finance annotation adapter sends a versioned same-origin PUT through its injected transport', async () => {
  const attempt = createFinanceAnnotationAttempt({ ...base, createIdempotencyKey: () => 'finance-retry-key' });
  const calls = [];
  const result = await saveFinanceAnnotation({
    request: async (...args) => {
      calls.push(args);
      return { ok: true, status: 201, json: async () => ({ id: 'annotation-demo', version: 1 }) };
    },
    attempt,
  });
  assert.equal(calls.length, 1);
  assert.equal(calls[0][0], `/v1/finance/source-rows/${base.sourceRowId}/annotation`);
  assert.equal(calls[0][1].method, 'PUT');
  assert.equal(calls[0][1].headers['if-match'], '"0"');
  assert.equal(calls[0][1].headers['idempotency-key'], 'finance-retry-key');
  assert.deepEqual(JSON.parse(calls[0][1].body), base.payload);
  assert.equal(calls[0][2], base.actor);
  assert.deepEqual(result.body, { id: 'annotation-demo', version: 1 });
});

test('finance annotation adapter rejects invalid annotation values before transport', async () => {
  let requests = 0;
  const request = async () => { requests += 1; return { ok: true, json: async () => ({}) }; };
  assert.throws(() => createFinanceAnnotationAttempt({ ...base, payload: { ...base.payload, status: 'sent' } }), TypeError);
  const attempt = createFinanceAnnotationAttempt({ ...base, createIdempotencyKey: () => 'key' });
  await assert.rejects(saveFinanceAnnotation({ request: null, attempt }), TypeError);
  assert.equal(requests, 0);
});
test('legacy local financial edits bind the reviewed UUID without weakening create absence',()=>{assert.throws(()=>createFinanceAnnotationAttempt({...base,annotationVersion:1}));const reviewedAnnotationId='22222222-2222-4222-8222-222222222222',attempt=createFinanceAnnotationAttempt({...base,annotationVersion:1,reviewedAnnotationId,createIdempotencyKey:()=> 'reviewed-key'});assert.equal(financeAnnotationAttemptMatchesRow(attempt,{...base,annotationVersion:1,reviewedAnnotationId:base.sourceRowId}),false);});
