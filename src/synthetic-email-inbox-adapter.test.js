import test from 'node:test';
import assert from 'node:assert/strict';
import { webcrypto } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { enqueueSyntheticEmailEnvelope, SYNTHETIC_EMAIL_SOURCE_IDS } from './synthetic-email-inbox-adapter.js';

globalThis.crypto ||= webcrypto;

const jsonResponse = (body, status = 200) => ({ ok: status >= 200 && status < 300, status, json: async () => body });

test('synthetic email adapter creates a disconnected Gmail proposal and submits only metadata fingerprints', async () => {
  const calls = [];
  const fetchImpl = async (path, options = {}) => {
    calls.push({ path, options });
    if (path === '/v1/agency/integration-connections' && !options.method) return jsonResponse({ items: [], externalServices: false });
    if (path === '/v1/agency/integration-connections' && options.method === 'POST') return jsonResponse({ id: 'connection-1', provider: 'gmail', status: 'disconnected', externalServices: false }, 201);
    if (path === '/v1/agency/integration-connections/connection-1/demo-events') return jsonResponse({ id: 'event-1', status: 'received', synthetic: true, externalServices: false }, 201);
    return jsonResponse({ detail: 'unexpected request' }, 404);
  };
  const result = await enqueueSyntheticEmailEnvelope({ fetchImpl, sourceMessageId: 'email-demo-new-lead-form' });
  assert.equal(result.synthetic, true);
  assert.equal(result.externalServices, false);
  assert.equal(calls.length, 3);
  assert.deepEqual(JSON.parse(calls[1].options.body), { provider: 'gmail' });
  const eventBody = JSON.parse(calls[2].options.body);
  assert.deepEqual(Object.keys(eventBody).sort(), ['demoSourceMessageId', 'eventType', 'occurredAt', 'payloadDigest', 'sourceEventKey'].sort());
  assert.equal(eventBody.eventType, 'gmail.message.received');
  assert.equal(eventBody.demoSourceMessageId, 'email-demo-new-lead-form');
  assert.match(eventBody.sourceEventKey, /^[a-f0-9]{64}$/);
  assert.match(eventBody.payloadDigest, /^[a-f0-9]{64}$/);
  assert.doesNotMatch(JSON.stringify(eventBody), /Maria|subject|sender|body|attachment|New lead/i);
  assert.deepEqual(Object.keys(calls[1].options.headers).sort(), ['content-type', 'idempotency-key']);
});

test('synthetic email source keys are deterministic for idempotent replay and reuse an existing disconnected proposal', async () => {
  const calls = [];
  const fetchImpl = async (path, options = {}) => {
    calls.push({ path, options });
    if (path === '/v1/agency/integration-connections') return jsonResponse({ items: [{ id: 'connection-existing', provider: 'gmail', status: 'disconnected' }] });
    if (path === '/v1/agency/integration-connections/connection-existing/demo-events') return jsonResponse({ id: 'event-replayed', status: 'received' });
    return jsonResponse({}, 404);
  };
  const first = await enqueueSyntheticEmailEnvelope({ fetchImpl, sourceMessageId: SYNTHETIC_EMAIL_SOURCE_IDS[0] });
  const firstKey = JSON.parse(calls[1].options.body).sourceEventKey;
  const second = await enqueueSyntheticEmailEnvelope({ fetchImpl, sourceMessageId: SYNTHETIC_EMAIL_SOURCE_IDS[0] });
  const secondKey = JSON.parse(calls[3].options.body).sourceEventKey;
  assert.equal(firstKey, secondKey);
  assert.equal(first.event.id, 'event-replayed');
  assert.equal(second.event.id, 'event-replayed');
  assert.equal(calls.filter(call => call.options.method === 'POST' && call.path === '/v1/agency/integration-connections').length, 0);
});

test('synthetic email adapter rejects unknown source references and non-disconnected Gmail proposals', async () => {
  let calls = 0;
  const fetchImpl = async () => { calls++; return jsonResponse({ items: [{ id: 'connection-live', provider: 'gmail', status: 'connected' }] }); };
  await assert.rejects(enqueueSyntheticEmailEnvelope({ fetchImpl, sourceMessageId: 'real-email-id' }), /sintéticos/i);
  assert.equal(calls, 0);
  await assert.rejects(enqueueSyntheticEmailEnvelope({ fetchImpl, sourceMessageId: SYNTHETIC_EMAIL_SOURCE_IDS[0] }), /no se puede agregar un fixture/i);
  assert.equal(calls, 1);
});

test('email details expose the metadata adapter only to the local Admin demo', async () => {
  const view = await readFile(new URL('./email-workspace-view.js', import.meta.url), 'utf8');
  const shell = await readFile(new URL('./full-demo.js', import.meta.url), 'utf8');
  assert.match(view, /data-email-integration-envelope/);
  assert.match(view, /context\.canQueueSyntheticInbox\?\./);
  assert.match(view, /queueSyntheticEmailToIntegrationInbox\(sourceMessageId,envelopeButton\)/);
  assert.match(shell, /state\.roleDemo==='Admin'&&localApiHasCapability\('agency\.access\.manage'\)/);
  assert.match(shell, /enqueueSyntheticEmailEnvelope\(\{fetchImpl:\(path,options\)=>localApiFetch\(path,options,actor\),sourceMessageId\}\)/);
});
