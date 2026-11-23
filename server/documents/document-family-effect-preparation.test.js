import assert from 'node:assert/strict';
import test from 'node:test';
import { createDocumentFamilyEffectPreparation as create } from './document-family-effect-preparation.js';
import { assertDocumentFamilyRetentionClock } from './document-family-retention-clock.js';
import { createSignedTenantStorageBinding } from '../test/fixtures/signed-tenant-storage-binding.js';
import { agency } from './document-family-disposition-test-fixture.js';
import { createDocumentFamilyInventorySnapshot as snap } from './document-family-retention-inventory.js';
import { model, clockFor, fakePool, id } from './document-family-effect-preparation-test-fixture.js';
function setup({ objects = true, inspect, hook, time, runtimeCurrent, timeout = 1000 } = {}) {
  const f = model({ objects }), io = { inspect: 0, remove: 0, receipt: 0 }, resourceId = f.input.evidence.proposal.storageResourceId;
  let live = true;
  const pool = fakePool(f, hook), clock = clockFor(agency, { observedAt: time, runtimeCurrent });
  const adapter = Object.freeze({ kind: 'synthetic-effect-preparation', resourceId, supportsAbortSignal: true,
    retentionCapabilities: Object.freeze({ scope: 'tenant-private', versionedConditionalDelete: true, durableRemovalReceipts: true, abortSignal: true }),
    async inspect(...args) { io.inspect++; return inspect ? inspect(...args) : { objectVersion: 'synthetic-v1', contentSha256: 'a'.repeat(64), byteSize: 37 }; },
    async removeIfUnchanged() { io.remove++; throw Error('PRIVATE no effect'); }, async getRemovalReceipt() { io.receipt++; throw Error('PRIVATE no receipt'); } });
  const config = { pool, agencyId: agency, clock, storageAdapter: adapter, tenantStorageBinding: createSignedTenantStorageBinding({ agencyId: agency, resourceId }), current: () => live, totalTimeoutMs: timeout };
  return { f, io, pool, clock, config, preparation: create(config), retire: () => { live = false; } };
}
const code = c => e => e.code === 'DOCUMENT_FAMILY_PREPARATION_' + c && !e.message.includes('PRIVATE') && !e.cause;
test('preparation combines native fence, signed time and exact approved physical versions in one transaction', async () => {
  const h = setup(), value = await h.preparation.prepare(h.f.command);
  assert.equal(value.state, 'prepared_observation'); assert.deepEqual(value.objects, h.f.input.evidence.proposal.objects);
  for (const k of ['executionAllowed', 'effectAuthorization', 'metadataErasureAllowed', 'durableIntentRecorded']) assert.equal(value[k], false);
  assert.ok(Object.isFrozen(value.objects[0])); assert.equal(value.time.blobThresholdReached, true); assert.equal(value.physicalVersions, 'observations_only');
  assert.deepEqual(h.io, { inspect: 1, remove: 0, receipt: 0 }); assert.equal(h.pool.queries.at(-1).sql, 'COMMIT'); assert.deepEqual(h.pool.released, [false]);
  const { preparationFingerprint, ...body } = value; assert.equal(preparationFingerprint, snap(body).fingerprint);
  assert.ok(h.pool.queries.some(q => q.sql === 'SET TRANSACTION ISOLATION LEVEL READ COMMITTED'));
});
test('clock provenance rejects a forged API surface before database or storage IO', () => {
  const h = setup(); assert.equal(assertDocumentFamilyRetentionClock(h.clock), h.clock);
  for (const fake of [{ sample: h.clock.sample, check: h.clock.check }, { sample() {}, check() {} }, structuredClone({ kind: 'clock' })]) assert.throws(() => create({ ...h.config, clock: fake }));
  assert.equal(h.pool.queries.length, 0);
});
test('unknown target is null; empty genuine family remains no-effects preparation', async () => {
  const missing = setup(); missing.f.reservation = null; assert.equal(await missing.preparation.prepare(missing.f.command), null); assert.equal(missing.io.inspect, 0);
  const h = setup({ objects: false }), value = await h.preparation.prepare(h.f.command); assert.deepEqual(value.objects, []); assert.deepEqual(h.io, { inspect: 0, remove: 0, receipt: 0 });
});
test('same bytes with a changed physical version fail; no CAS or receipt lookup follows', async () => {
  for (const response of [{ objectVersion: 'v2', contentSha256: 'a'.repeat(64), byteSize: 37 }, { objectVersion: 'synthetic-v1', contentSha256: 'b'.repeat(64), byteSize: 37 }, null]) {
    const h = setup({ inspect: async () => response }); await assert.rejects(h.preparation.prepare(h.f.command), code('OBJECT_CHANGED')); assert.equal(h.pool.queries.at(-1).sql, 'ROLLBACK'); assert.equal(h.io.remove + h.io.receipt, 0);
  }
});
test('early signed UTC threshold fails before physical inspection', async () => {
  const h = setup({ time: '2026-11-18T00:00:00.000000Z' }); await assert.rejects(h.preparation.prepare(h.f.command), code('NOT_DUE')); assert.equal(h.io.inspect, 0);
});
test('native consumed identity, current consent, plan and bound storage resource are mandatory', async () => {
  for (const mutate of [f => f.reservation.consentCurrent = false, f => f.reservation.lastEvent = { ...f.reservation.lastEvent, id: id(99) },
    f => f.command.termsFingerprint = 'f'.repeat(64), f => f.consent.authorizationCurrent = false, f => f.record.planCurrent = false,
    f => f.record.plan.planFingerprint = 'f'.repeat(64), f => f.input.evidence.proposal.storageResourceId = 'objects:other']) {
    const h = setup(); mutate(h.f); await assert.rejects(h.preparation.prepare(h.f.command)); assert.equal(h.io.inspect, 0); assert.equal(h.io.remove, 0);
  }
});
test('selectors are captured before pool await and getters/authority injections fail before connect', async () => {
  let raw; const h = setup({ hook(sql) { if (sql === 'CONNECT') { raw.reservationId = id(99); raw.runtimeLease.generation++; } } });
  raw = structuredClone(h.f.command); const out = await h.preparation.prepare(raw); assert.equal(out.reservationId, h.f.command.reservationId); assert.equal(out.time.scope.runtimeLease.generation, 1);
  let invoked = 0; const g = setup(); const getter = Object.defineProperty({ ...g.f.command }, 'reservationId', { enumerable: true, get() { invoked++; return id(6); } });
  for (const input of [getter, { ...g.f.command, actorId: id(99) }, { ...g.f.command, [Symbol()]: true }, { ...g.f.command, signal: {} }]) await assert.rejects(g.preparation.prepare(input), code('INVALID'));
  assert.equal(invoked, 0); assert.equal(g.pool.queries.length, 0);
});
test('source drift after physical IO is rederived before the observation can commit', async () => {
  let h; h = setup({ inspect: async () => { h.f.input.inventory.inventory.activeHolds.document_blob = 1; return { objectVersion: 'synthetic-v1', contentSha256: 'a'.repeat(64), byteSize: 37 }; } });
  await assert.rejects(h.preparation.prepare(h.f.command)); assert.equal(h.pool.queries.at(-1).sql, 'ROLLBACK');
});
test('runtime retirement during inspection discards prepared result', async () => {
  let active = true;
  const h = setup({ runtimeCurrent: async () => active, inspect: async () => { active = false; return { objectVersion: 'synthetic-v1', contentSha256: 'a'.repeat(64), byteSize: 37 }; } });
  await assert.rejects(h.preparation.prepare(h.f.command)); assert.equal(h.pool.queries.at(-1).sql, 'ROLLBACK');
});
test('ignored storage cancellation is bounded and late inspection cannot commit a result', async () => {
  let late;
  const h = setup({ timeout: 100, inspect: () => new Promise(r => { late = r; }) }); await assert.rejects(h.preparation.prepare(h.f.command), code('TIMEOUT'));
  assert.equal(h.pool.queries.at(-1).sql, 'ROLLBACK'); late({ objectVersion: 'synthetic-v1', contentSha256: 'a'.repeat(64), byteSize: 37 }); await new Promise(r => setImmediate(r)); assert.equal(h.pool.queries.filter(q => q.sql === 'COMMIT').length, 0);
});
test('abort, disposal and context retirement reject before IO or after COMMIT', async () => {
  const h = setup(), c = new AbortController(); c.abort(); await assert.rejects(h.preparation.prepare({ ...h.f.command, signal: c.signal }), code('ABORTED')); assert.equal(h.pool.queries.length, 0);
  h.preparation.dispose(); await assert.rejects(h.preparation.prepare(h.f.command), code('CONTEXT_CHANGED'));
  let g; g = setup({ hook(sql) { if (sql === 'COMMIT') g.retire(); } }); await assert.rejects(g.preparation.prepare(g.f.command), code('CONTEXT_CHANGED')); assert.equal(g.io.remove + g.io.receipt, 0);
});
test('COMMIT uncertainty and rollback failure never return preparation or retry and discard the connection', async () => {
  const h = setup({ hook(sql) { if (['COMMIT', 'ROLLBACK'].includes(sql)) throw Error('PRIVATE uncertainty'); } }); await assert.rejects(h.preparation.prepare(h.f.command), code('UNAVAILABLE'));
  assert.deepEqual(h.pool.released, [true]); assert.equal(h.pool.queries.filter(q => q.sql === 'COMMIT').length, 1); assert.equal(h.io.remove + h.io.receipt, 0);
});
