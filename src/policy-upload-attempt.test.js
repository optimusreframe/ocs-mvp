import assert from 'node:assert/strict';
import { test } from 'node:test';
import { clearPendingPolicyUpload, getPolicyUploadAttempt, policyUploadAttemptScope, readPendingPolicyUpload } from './policy-upload-attempt.js';

function makeStorage(initial = null) {
  const values = new Map(initial ? [['ocs:pending-policy-upload:v1:synthetic-client', JSON.stringify(initial)]] : []);
  return { getItem: key => values.get(key) || null, removeItem: key => values.delete(key), values };
}

test('legacy upload cleanup reveals only the opaque key, not retained file metadata', () => {
  const storage = makeStorage({ idempotencyKey: 'synthetic-upload-key-01', size: 420, mediaType: 'application/pdf', lastModified: 12345, policyId: 'synthetic-policy' });
  assert.deepEqual(readPendingPolicyUpload(storage, 'synthetic-client'), { idempotencyKey: 'synthetic-upload-key-01' });
  assert.equal(clearPendingPolicyUpload(storage, 'synthetic-client', 'wrong-key'), false);
  assert.equal(clearPendingPolicyUpload(storage, 'synthetic-client', 'synthetic-upload-key-01'), true);
  assert.equal(readPendingPolicyUpload(storage, 'synthetic-client'), null);
});

test('legacy cleanup ignores malformed markers and does not create new upload metadata', () => {
  const malformed = makeStorage({ idempotencyKey: 'bad key', size: 420, mediaType: 'application/pdf', lastModified: 12345 });
  assert.equal(readPendingPolicyUpload(malformed, 'synthetic-client'), null);
  assert.equal(clearPendingPolicyUpload(malformed, 'synthetic-client', 'bad key'), false);
  assert.equal(malformed.values.size, 1);
});

test('synthetic upload retries reuse an in-memory idempotency key only for the same request scope', () => {
  let sequence = 0;
  const createKey = () => `synthetic-upload-key-${String(++sequence).padStart(4, '0')}`;
  const first = getPolicyUploadAttempt(null, { actor: 'admin', clientId: 'synthetic-client', policyId: null, createKey });
  const retry = getPolicyUploadAttempt(first, { actor: 'admin', clientId: 'synthetic-client', policyId: null, createKey });
  const differentPolicy = getPolicyUploadAttempt(retry, { actor: 'admin', clientId: 'synthetic-client', policyId: 'synthetic-policy', createKey });
  const differentActor = getPolicyUploadAttempt(differentPolicy, { actor: 'adjuster', clientId: 'synthetic-client', policyId: 'synthetic-policy', createKey });
  assert.equal(first.idempotencyKey, retry.idempotencyKey);
  assert.notEqual(retry.idempotencyKey, differentPolicy.idempotencyKey);
  assert.notEqual(differentPolicy.idempotencyKey, differentActor.idempotencyKey);
  assert.equal(Object.isFrozen(first), true);
});

test('upload attempt scope separates different bytes even when file metadata is identical', () => {
  const input={actor:'admin',role:'Admin',agencyContext:'agency-a',clientId:'client-a',policyId:'policy-a',fileName:'policy.pdf',mediaType:'application/pdf',byteSize:1024,lastModified:123,contentFingerprint:'a'.repeat(64)};
  let sequence=0;const attempts=new Map();
  const getAttempt=scope=>{const key=policyUploadAttemptScope(scope);const current=attempts.get(key);const attempt=getPolicyUploadAttempt(current,{actor:scope.actor,clientId:scope.clientId,policyId:scope.policyId,createKey:()=>`content-upload-key-${String(++sequence).padStart(4,'0')}`});attempts.set(key,attempt);return attempt};
  const first=getAttempt(input);const retry=getAttempt({...input});
  assert.equal(retry.idempotencyKey,first.idempotencyKey,'the same bytes preserve a retry key');
  const changedBytes=getAttempt({...input,contentFingerprint:'b'.repeat(64)});
  assert.notEqual(changedBytes.idempotencyKey,first.idempotencyKey,'different bytes rotate the key despite identical file metadata');
  assert.equal(getAttempt(input).idempotencyKey,first.idempotencyKey,'returning to the same unresolved payload retains its exact key');
  assert.notEqual(getAttempt({...input,agencyContext:'agency-b'}).idempotencyKey,first.idempotencyKey);
  assert.notEqual(getAttempt({...input,role:'Adjuster'}).idempotencyKey,first.idempotencyKey);
  for(const contentFingerprint of ['', 'a'.repeat(63), 'g'.repeat(64), 'A'.repeat(64)])assert.throws(()=>policyUploadAttemptScope({...input,contentFingerprint}),/complete file and tenant scope/);
  assert.throws(()=>policyUploadAttemptScope({...input,lastModified:-1}),/complete file and tenant scope/);
});
