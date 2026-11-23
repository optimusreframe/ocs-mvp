import { test } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { encryptPortalDeliveryPayload } from './portal-delivery-envelope.js';
import { createPortalDeliveryWorker, PortalDeliveryWorkerError } from './portal-delivery-worker.js';
import { createPortalDeliveryWorkerRepository, PortalDeliveryRepositoryError } from './portal-delivery-worker-repository.js';

const agencyId = '11111111-1111-4111-8111-111111111111';
const actorId = '00000000-0000-4000-8000-000000000021';
const keyId = 'enc-v1';
const key = Buffer.alloc(32, 37);
const baseProviders = (emailSend = async () => ({ status: 'accepted', providerReceipt: 'gmail:demo-message-01' })) => ({
  email: { kind: 'gmail-portal-delivery', timeoutMs: 1000, send: emailSend },
  sms: { kind: 'vonage-portal-delivery', timeoutMs: 1000, send: async () => ({ status: 'accepted', providerReceipt: `vonage:${randomUUID()}` }) },
});

function fixture({ channel = 'email', body = 'Synthetic welcome', providerSend, finishError, aborted = false } = {}) {
  const intentId = randomUUID();
  const envelope = encryptPortalDeliveryPayload({
    destination: channel === 'email' ? 'demo@example.invalid' : '+12025550143', body,
  }, { agencyId, intentId, keyId, key, channel, kind: 'customer_welcome' });
  let leased = false;
  const calls = { sends: [], completions: [], leases: 0 };
  const providerSendFor = async (payload) => {
    calls.sends.push(payload);
    return providerSend ? providerSend(payload) : { status: 'accepted', providerReceipt: channel === 'email' ? 'gmail:demo-message-01' : `vonage:${randomUUID()}` };
  };
  const repository = {
    async listEncryptionKeyUsage() { return [{ keyId, retainedCiphertexts: '1' }]; },
    async lease(input) {
      calls.leases += 1;
      assert.deepEqual(input, { agencyId, leaseSeconds: 120 });
      if (leased) return null;
      leased = true;
      return {
        intentId, kind: 'customer_welcome', channel, encryptionKeyId: keyId,
        nonce: envelope.nonce, tag: envelope.tag, ciphertext: envelope.ciphertext,
        attempt: 1, leaseActorId: actorId, leaseToken: randomUUID(), leaseExpiresAt: new Date(Date.now() + 120_000),
      };
    },
    async finish(input) {
      calls.completions.push(input);
      if (finishError) throw finishError;
      const state = { accepted: 'delivered', provider_rejected: 'failed', provider_retryable: 'retry', provider_ambiguous: 'review_required' }[input.outcome];
      return { intentId, status: state, attempt: 1 };
    },
  };
  const providers = baseProviders(providerSendFor);
  providers.sms.send = providerSendFor;
  if (aborted) providers.email.send = async () => { throw new Error('should not send'); };
  const worker = createPortalDeliveryWorker({ agencyId, repository, keyring: new Map([[keyId, key]]), providers });
  return { worker, repository, calls, intentId };
}

test('portal delivery worker decrypts one tenant-bound lease, routes locally, and persists an accepted receipt', async () => {
  const { worker, calls, intentId } = fixture();
  const result = await worker.processOne();
  assert.deepEqual(result, { status: 'delivered', intentId, attempt: 1 });
  assert.equal(calls.sends.length, 1);
  assert.equal(calls.sends[0].destination, 'demo@example.invalid');
  assert.equal(calls.sends[0].body, 'Synthetic welcome');
  assert.equal(calls.completions[0].outcome, 'accepted');
  assert.equal(calls.completions[0].providerReceipt, 'gmail:demo-message-01');
  assert.equal(Object.hasOwn(result, 'destination'), false);
});

test('portal delivery worker uses Vonage adapter only for synthetic SMS payloads', async () => {
  const { worker, calls, intentId } = fixture({ channel: 'sms' });
  const result = await worker.processOne();
  assert.equal(result.status, 'delivered');
  assert.equal(result.intentId, intentId);
  assert.equal(calls.sends[0].destination, '+12025550143');
  assert.match(calls.completions[0].providerReceipt, /^vonage:[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i);
});

test('portal delivery worker quarantines corrupted encrypted payload without provider invocation', async () => {
  const state = fixture();
  const lease = await state.repository.lease({ agencyId, leaseSeconds: 120 });
  state.repository.lease = async () => ({ ...lease, tag: Buffer.alloc(16, 0) });
  const result = await state.worker.processOne();
  assert.equal(result.status, 'review_required');
  assert.equal(state.calls.sends.length, 0);
  assert.equal(state.calls.completions[0].outcome, 'provider_ambiguous');
});

test('portal delivery worker schedules retry only for an explicit retryable provider result', async () => {
  const { worker, calls } = fixture({ providerSend: async () => { throw Object.assign(new Error('rate limited'), { code: 'provider_retryable' }); } });
  const result = await worker.processOne();
  assert.equal(result.status, 'retry');
  assert.equal(calls.completions[0].outcome, 'provider_retryable');
  assert.equal(calls.completions[0].providerReceipt, null);
});

test('portal delivery worker sends ambiguous provider outcomes to manual review', async () => {
  const { worker, calls } = fixture({ providerSend: async () => { throw new Error('network outcome unknown'); } });
  const result = await worker.processOne();
  assert.equal(result.status, 'review_required');
  assert.equal(calls.completions[0].outcome, 'provider_ambiguous');
});

test('portal delivery worker does not retry locally when persistence after provider invocation is uncertain', async () => {
  const state = fixture({ finishError: new Error('sensitive database detail') });
  await assert.rejects(state.worker.processOne(), (error) => error instanceof PortalDeliveryWorkerError
    && error.code === 'PORTAL_DELIVERY_COMPLETION_UNCONFIRMED'
    && !error.message.includes('sensitive'));
  assert.equal(state.calls.sends.length, 1);
  assert.equal(state.calls.completions.length, 1);
});

test('portal delivery worker honors pre-aborted shutdown without leasing or sending', async () => {
  let leaseCalls = 0;
  const repository = { listEncryptionKeyUsage: async () => [], lease: async () => { leaseCalls += 1; }, finish: async () => null };
  const controller = new AbortController(); controller.abort();
  const worker = createPortalDeliveryWorker({ agencyId, repository, keyring: new Map([[keyId, key]]), providers: baseProviders() });
  assert.deepEqual(await worker.processOne({ signal: controller.signal }), { status: 'interrupted' });
  assert.equal(leaseCalls, 0);
});

test('portal delivery run observes only a frozen status and does not expose the intent ID or receipt', async () => {
  const state = fixture();
  const controller = new AbortController();
  const observations = [];
  let mutationRejected = false;
  const result = await state.worker.run({ signal: controller.signal, pollIntervalMs: 100, onResult: (event) => {
    observations.push(event);
    try { event.status = 'failed'; } catch { mutationRejected = true; }
    controller.abort();
    throw new Error('synthetic observer failure');
  } });
  assert.deepEqual(result, { status: 'stopped', processed: 1 });
  assert.deepEqual(observations, [{ eventType: 'portal.delivery', status: 'delivered' }]);
  assert.equal(Object.isFrozen(observations[0]), true);
  assert.equal(mutationRejected, true);
  assert.doesNotMatch(JSON.stringify(observations), /intentId|leaseToken|providerReceipt|gmail:demo-message|agencyId/);
  assert.equal(state.calls.sends.length, 1, 'observer failure does not replay the simulated send');
  assert.equal(state.calls.completions.length, 1);
});

test('portal delivery run reports shutdown during lease acquisition without exposing the leased intent', async () => {
  const state = fixture();
  const controller = new AbortController();
  const lease = state.repository.lease.bind(state.repository);
  state.repository.lease = async (input) => { const item = await lease(input); controller.abort(); return item; };
  const observations = [];
  const result = await state.worker.run({ signal: controller.signal, pollIntervalMs: 100,
    onResult: (event) => observations.push(event) });
  assert.deepEqual(result, { status: 'stopped', processed: 0 });
  assert.deepEqual(observations, [{ eventType: 'portal.delivery', status: 'interrupted' }]);
  assert.doesNotMatch(JSON.stringify(observations), /intentId|leaseToken|providerReceipt|agencyId/);
  assert.equal(state.calls.sends.length, 0);
  assert.equal(state.calls.completions.length, 0);
});

test('portal delivery run maps an unexpected repository status to the bounded failed observation', async () => {
  const state = fixture();
  const controller = new AbortController();
  state.repository.finish = async () => ({ intentId: state.intentId, status: 'private-repository-detail', attempt: 1 });
  const observations = [];
  const result = await state.worker.run({ signal: controller.signal, pollIntervalMs: 100, onResult: (event) => {
    observations.push(event);
    controller.abort();
  } });
  assert.deepEqual(result, { status: 'stopped', processed: 1 });
  assert.deepEqual(observations, [{ eventType: 'portal.delivery', status: 'failed' }]);
  assert.doesNotMatch(JSON.stringify(observations), /intentId|leaseToken|providerReceipt|private-repository-detail|agencyId/);
});

test('portal delivery observations cover the closed idle, retry, failure, and reconciliation outcomes', async () => {
  const scenarios = [
    ['idle', (state) => { state.repository.lease = async () => null; }, 0],
    ['retry', null, 1, async () => { throw Object.assign(new Error('provider detail'), { code: 'provider_retryable' }); }],
    ['failed', null, 1, async () => { throw Object.assign(new Error('provider detail'), { code: 'provider_rejected' }); }],
    ['review_required', null, 1, async () => { throw new Error('provider response detail'); }],
  ];
  for (const [status, prepare, processed, providerSend] of scenarios) {
    const state = fixture(providerSend ? { providerSend } : {});
    prepare?.(state);
    const controller = new AbortController();
    const observations = [];
    const result = await state.worker.run({ signal: controller.signal, pollIntervalMs: 100, onResult: (event) => {
      observations.push(event);
      controller.abort();
    } });
    assert.deepEqual(result, { status: 'stopped', processed });
    assert.deepEqual(observations, [{ eventType: 'portal.delivery', status }]);
    assert.doesNotMatch(JSON.stringify(observations), /intentId|leaseToken|providerReceipt|provider detail|customer|agencyId/);
  }
});

test('portal delivery worker checks every retained ciphertext key before leasing any intent', async () => {
  const state = fixture();
  state.repository.listEncryptionKeyUsage = async () => [{ keyId: 'retained-old-key', retainedCiphertexts: '2' }];
  await assert.rejects(state.worker.processOne(), (error) => error instanceof PortalDeliveryWorkerError
    && error.code === 'PORTAL_DELIVERY_ENCRYPTION_KEY_UNAVAILABLE');
  assert.equal(state.calls.leases, 0);
  assert.equal(state.calls.sends.length, 0);
});

test('portal delivery worker enforces timeout headroom and rejects invalid worker identity', () => {
  assert.throws(() => createPortalDeliveryWorker({ agencyId, workerActorId: randomUUID(), repository: { listEncryptionKeyUsage() {}, lease() {}, finish() {} }, keyring: new Map([[keyId, key]]), providers: baseProviders() }), TypeError);
  const slowProviders = baseProviders();
  slowProviders.email.timeoutMs = 30_000;
  assert.throws(() => createPortalDeliveryWorker({ agencyId, leaseSeconds: 30, repository: { listEncryptionKeyUsage() {}, lease() {}, finish() {} }, keyring: new Map([[keyId, key]]), providers: slowProviders }), /lease must exceed/);
});

test('portal delivery PostgreSQL repository runs only fixed capability-role function calls in a tenant transaction', async () => {
  const statements = [];
  const client = {
    async query(sql, values = []) {
      statements.push({ sql, values });
      if (sql.startsWith('SELECT public.app_verify_portal_delivery_worker_identity')) return { rows: [{ active: true }] };
      if (sql.startsWith('SELECT * FROM public.app_portal_delivery_key_usage')) return { rows: [{ encryption_key_id: 'enc-v1', retained_ciphertexts: '3' }] };
      if (sql.startsWith('SELECT * FROM public.app_lease')) return { rows: [{ intent_id: randomUUID(), kind: 'customer_welcome', channel: 'email', encryption_key_id: keyId, encryption_nonce: Buffer.alloc(12), encryption_tag: Buffer.alloc(16), encrypted_payload: Buffer.from('cipher'), attempt: 1, lease_actor_id: actorId, lease_token: randomUUID(), lease_expires_at: new Date() }] };
      if (sql.startsWith('SELECT * FROM public.app_finish')) return { rows: [{ intent_id: values[1], status: 'delivered', attempt: 1, failure_code: null, available_at: new Date() }] };
      return { rows: [] };
    }, release(destroy = false) { statements.push({ sql: destroy ? 'DESTROY' : 'RELEASE' }); },
  };
  const repository = createPortalDeliveryWorkerRepository({ pool: { connect: async () => client } });
  assert.equal(await repository.verifyIdentity({ agencyId }), true);
  assert.deepEqual(await repository.listEncryptionKeyUsage({ agencyId }), [{ keyId: 'enc-v1', retainedCiphertexts: '3' }]);
  const lease = await repository.lease({ agencyId, leaseSeconds: 120 });
  assert.ok(Buffer.isBuffer(lease.ciphertext));
  const done = await repository.finish({ agencyId, intentId: lease.intentId, leaseToken: lease.leaseToken, outcome: 'accepted', providerReceipt: 'gmail:demo-message-01' });
  assert.equal(done.status, 'delivered');
  assert.match(statements[1].sql, /SET LOCAL ROLE ocs_portal_delivery_worker/);
  assert.match(statements[2].sql, /set_config\('ocs.agency_id'/);
  assert.deepEqual(statements.filter((statement) => statement.sql.startsWith('SELECT public.app_verify_') || statement.sql.startsWith('SELECT * FROM public.app_')).map((statement) => statement.values[0]), [agencyId, agencyId, agencyId, agencyId]);
  assert.equal(statements.filter((statement) => statement.sql === 'COMMIT').length, 4);
});

test('portal delivery PostgreSQL repository hides SQL details and rejects unsafe completion inputs', async () => {
  const client = { async query(sql) { if (sql === 'BEGIN') return; if (sql === 'ROLLBACK') return; throw Object.assign(new Error('private SQL detail'), { code: '42501' }); }, release() {} };
  const repository = createPortalDeliveryWorkerRepository({ pool: { connect: async () => client } });
  await assert.rejects(repository.lease({ agencyId, leaseSeconds: 120 }), (error) => error instanceof PortalDeliveryRepositoryError
    && error.code === 'PORTAL_DELIVERY_NOT_AUTHORIZED' && !error.message.includes('private SQL'));
  await assert.rejects(repository.listEncryptionKeyUsage({ agencyId }), (error) => error instanceof PortalDeliveryRepositoryError
    && error.code === 'PORTAL_DELIVERY_NOT_AUTHORIZED' && !error.message.includes('private SQL'));
  await assert.rejects(repository.finish({ agencyId, intentId: randomUUID(), leaseToken: randomUUID(), outcome: 'anything' }), TypeError);
});

test('portal delivery repository destroys its pooled client when rollback cannot be confirmed',async()=>{
  const calls=[];
  const client={async query(sql){calls.push(sql);if(sql==='BEGIN')return{rows:[]};if(sql==='ROLLBACK')throw new Error('synthetic rollback failure');if(sql.startsWith('SELECT public.app_verify_portal_delivery_worker_identity'))throw Object.assign(new Error('private database detail'),{code:'42501'});return{rows:[]};},release(destroy=false){calls.push(destroy?'DESTROY':'RELEASE')}};
  const repository=createPortalDeliveryWorkerRepository({pool:{connect:async()=>client}});
  await assert.rejects(repository.verifyIdentity({agencyId}),error=>error instanceof PortalDeliveryRepositoryError);
  assert.deepEqual(calls.slice(-2),['ROLLBACK','DESTROY']);
});
