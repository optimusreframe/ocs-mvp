import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { createPolicyExtractionProvider, extractPolicyCandidates } from './policy-extraction-provider.js';

const bytes = Buffer.from('%PDF-1.4 synthetic policy fixture');
const sourceDocument = Object.freeze({
  id: 'synthetic-document-id', agencyId: 'synthetic-agency-id', clientId: 'synthetic-client-id', claimId: 'synthetic-claim-id',
  documentType: 'policy_source', classification: 'internal', visibility: 'internal', status: 'available_internal', scanStatus: 'clean',
  mediaType: 'application/pdf', byteSize: bytes.length, contentSha256: createHash('sha256').update(bytes).digest('hex'),
});
const candidates = Object.freeze({ policy: Object.freeze({ carrierName: Object.freeze({ value: 'Synthetic Carrier', confidence: 0.93, sourcePage: 1 }) }) });

test('provider defaults disabled and refuses an adapter when provider is none', async () => {
  const provider = createPolicyExtractionProvider();
  assert.equal(provider.enabled, false);
  await assert.rejects(extractPolicyCandidates({ provider, sourceDocument, bytes }), error => error.code === 'PRECONDITION_FAILED' && error.status === 503);
  assert.throws(() => createPolicyExtractionProvider({ extract: async () => ({ candidates }) }), /disabled/);
  assert.throws(() => createPolicyExtractionProvider({ provider: 'unexpected-provider', model: 'test-model', version: 'test-v1', extract: async () => ({ candidates }) }), /provider is invalid/);
  assert.throws(() => createPolicyExtractionProvider({ provider: 'openai', extract: async () => ({ candidates }) }), /model and version/);
});

test('adapter receives only verified bytes, MIME, and abort signal, and returns allowlisted fields with engine provenance', async () => {
  let adapterInput; let adapterBytesAtCall;
  const provider = createPolicyExtractionProvider({ provider: 'openai', model: 'test-model', version: 'test-v1', extract: async input => { adapterInput = input; adapterBytesAtCall = Buffer.from(input.bytes); return { candidates }; } });
  const result = await extractPolicyCandidates({ provider, sourceDocument, bytes });
  assert.deepEqual(Object.keys(adapterInput).sort(), ['bytes', 'mediaType', 'signal']);
  assert.deepEqual(adapterBytesAtCall, bytes);
  assert.equal(adapterInput.mediaType, 'application/pdf');
  assert.equal(adapterInput.signal instanceof AbortSignal, true);
  assert.deepEqual(result, { provider: 'openai', model: 'test-model', version: 'test-v1', candidates });
  assert.ok(adapterInput.bytes.every(byte => byte === 0), 'provider input bytes are zeroed after the adapter completes');
});

test('provider usage metadata is bounded, allowlisted, and preserved for pre-commit cost settlement',async()=>{
  const usage={inputTokens:125,cachedInputTokens:12,cacheWriteTokens:3,outputTokens:41};
  const provider=createPolicyExtractionProvider({provider:'anthropic',model:'test-model',version:'test-v1',extract:async()=>({candidates,usage})});
  const result=await extractPolicyCandidates({provider,sourceDocument,bytes});
  assert.deepEqual(result.usage,usage);
  for(const invalid of [null,{}, {inputTokens:-1},{inputTokens:1,unbilledField:2},{inputTokens:1_000_000_001},{inputTokens:0,cachedInputTokens:0,cacheWriteTokens:0,outputTokens:0}]){
    const invalidProvider=createPolicyExtractionProvider({provider:'anthropic',model:'test-model',version:'test-v1',extract:async()=>({candidates,usage:invalid})});
    await assert.rejects(extractPolicyCandidates({provider:invalidProvider,sourceDocument,bytes}),error=>error.code==='VALIDATION_ERROR');
  }
});

test('unverified, non-policy, non-internal, unclean, unsupported, or changed sources never reach the adapter', async () => {
  let calls = 0;
  const provider = createPolicyExtractionProvider({ provider: 'openai', model: 'test-model', version: 'test-v1', extract: async () => { calls += 1; return { candidates }; } });
  for (const patch of [
    { documentType: 'claim_photo' }, { classification: 'customer_shareable' }, { visibility: 'customer' },
    { status: 'quarantined' }, { scanStatus: 'pending' }, { mediaType: 'text/plain' }, { contentSha256: 'a'.repeat(64) },
    { byteSize: null },
  ]) {
    await assert.rejects(extractPolicyCandidates({ provider, sourceDocument: { ...sourceDocument, ...patch }, bytes }), /Policy extraction requires|content changed|bytes are unavailable/);
  }
  const changedBytes = Buffer.from('different');
  await assert.rejects(extractPolicyCandidates({ provider, sourceDocument: { ...sourceDocument, byteSize: changedBytes.length }, bytes: changedBytes }), /content changed/);
  assert.equal(calls, 0);
});

test('adapter cannot return arbitrary fields, source excerpts, invalid candidates, or an empty result', async () => {
  for (const result of [
    { candidates, rawText: 'sensitive source excerpt' },
    { candidates, actions: [{ type: 'send_email', to: 'synthetic@example.test' }] },
    { candidates, toolCalls: [{ name: 'publish_document', arguments: { claimId: 'foreign-tenant-claim' } }] },
    { candidates, externalEffects: ['send_payment', 'notify_customer'] },
    { candidates: { client: { bankAccount: { value: '1234', confidence: 0.9, sourcePage: 1 } } } },
    { candidates: {} },
  ]) {
    const provider = createPolicyExtractionProvider({ provider: 'openai', model: 'test-model', version: 'test-v1', extract: async () => result });
    await assert.rejects(extractPolicyCandidates({ provider, sourceDocument, bytes }), error => ['VALIDATION_ERROR'].includes(error.code));
  }
});

test('adapter timeout aborts processing and produces no candidate draft', async () => {
  let signal; let adapterBytes;
  const provider = createPolicyExtractionProvider({ provider: 'openai', model: 'test-model', version: 'test-v1', timeoutMs: 100, extract: input => { signal = input.signal; adapterBytes = input.bytes; return new Promise(() => {}); } });
  await assert.rejects(extractPolicyCandidates({ provider, sourceDocument, bytes }), error => error.code === 'PRECONDITION_FAILED' && error.status === 503);
  assert.equal(signal.aborted, true);
  assert.ok(adapterBytes.every(byte => byte === 0), 'timed-out adapter input bytes are zeroed');
});

test('worker shutdown aborts a running adapter and does not accept its late result', async () => {
  const controller = new AbortController();
  let providerSignal; let adapterBytes;
  const provider = createPolicyExtractionProvider({ provider: 'openai', model: 'test-model', version: 'test-v1', extract: input => {
    providerSignal = input.signal;
    adapterBytes = input.bytes;
    return new Promise(resolve => setTimeout(() => resolve({ candidates }), 200));
  } });
  const extraction = extractPolicyCandidates({ provider, sourceDocument, bytes, signal: controller.signal });
  await new Promise(resolve => setTimeout(resolve, 5));
  controller.abort();
  await assert.rejects(extraction, error => error.code === 'PRECONDITION_FAILED' && error.status === 503);
  assert.equal(providerSignal.aborted, true);
  assert.ok(adapterBytes.every(byte => byte === 0), 'interrupted adapter input bytes are zeroed');
});
