import test from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { admin } from './staff-shared-view-api-fixture.js';
import { consentFixture } from './document-family-consent-fixture.js';
import { createDocumentFamilyReservationRepository } from '../documents/document-family-reservations.js';
import { createDocumentFamilyEffectPreparation } from '../documents/document-family-effect-preparation.js';
import { clockFor, runtime } from '../documents/document-family-effect-preparation-test-fixture.js';
import { createSignedTenantStorageBinding } from './fixtures/signed-tenant-storage-binding.js';
const worker = '00000000-0000-4000-8000-000000000019';
async function setup(t, { physicalObject = true, stage = 'consumed' } = {}) {
  const f = await consentFixture(t, { physicalObject }), terms = await f.repo.preview(f.requester, f.selectors), requestId = randomUUID();
  await f.repo.request(f.requester, { ...f.selectors, requestId, termsFingerprint: terms.termsFingerprint });
  const consent = await f.repo.decide(f.reviewer, { documentId: f.document, requestId, decisionId: randomUUID(), result: 'approve' });
  const reservations = createDocumentFamilyReservationRepository({ pool: f.workers, agencyId: f.agency, current: () => true }), reservationId = randomUUID(), consumeEventId = randomUUID();
  await reservations.reserve({ documentId: f.document, consentRequestId: requestId, reservationId, termsFingerprint: terms.termsFingerprint });
  if (stage !== 'reserved') {
    const lease = await reservations.lease({ reservationId, eventId: randomUUID(), leaseToken: randomUUID(), leaseSeconds: 30 });
    if (stage === 'consumed') await reservations.consume({ reservationId, eventId: consumeEventId, leaseToken: lease.lastEvent.leaseToken, leaseFence: lease.lastEvent.leaseFence });
    if (stage === 'cancelled') await reservations.cancel({ reservationId, eventId: randomUUID() });
  }
  const binding = createSignedTenantStorageBinding({ agencyId: f.agency, resourceId: f.resourceId });
  const clock = clockFor(f.agency), config = { pool: f.workers, agencyId: f.agency, current: () => true, clock, storageAdapter: f.adapter, tenantStorageBinding: binding, totalTimeoutMs: 5000 };
  const preparation = createDocumentFamilyEffectPreparation(config); t.after(() => { preparation.dispose(); clock.dispose(); });
  return { ...f, terms, consent, reservations, config, preparation, command: { reservationId, consumeEventId, termsFingerprint: terms.termsFingerprint, runtimeLease: runtime(f.agency) } };
}
const code = c => e => e.code === 'DOCUMENT_FAMILY_PREPARATION_' + c;
test('Native held source fence reinspects one approved physical object without CAS, receipt or mutation', async t => {
  const f = await setup(t), before = await f.facts(), count = f.io.inspect, out = await f.preparation.prepare(f.command);
  assert.equal(out.objects.length, 1); assert.equal(out.objects[0].objectVersion, 'synthetic-v1'); assert.equal(out.time.blobThresholdReached, true);
  assert.equal(out.executionAllowed, false); assert.equal(out.effectAuthorization, false); assert.equal(out.durableIntentRecorded, false);
  assert.equal(f.io.inspect, count + 1); assert.equal(f.io.remove + f.io.receipt, 0); assert.deepEqual(await f.facts(), before);
  assert.equal((await f.reservations.read({ reservationId: f.command.reservationId })).state, 'consumed');
});
test('Native reserved/leased/cancelled checkpoints cannot prepare a physical effect', async t => {
  for (const stage of ['reserved', 'leased', 'cancelled']) {
    const f = await setup(t, { stage }), before = f.io.inspect; await assert.rejects(f.preparation.prepare(f.command), code('CONTEXT_CHANGED')); assert.equal(f.io.inspect, before);
  }
});
test('Native no-object genuine archived family yields an empty observation without erasure permission', async t => {
  const f = await setup(t, { physicalObject: false }), out = await f.preparation.prepare(f.command); assert.deepEqual(out.objects, []); assert.equal(out.metadataErasureAllowed, false); assert.equal(f.io.inspect + f.io.remove + f.io.receipt, 0);
});
test('Native consent revoke, metadata hold, policy drift or retired Admin wins before preparation and blocks inspection', async t => {
  for (const mode of ['revoke', 'hold', 'policy', 'role']) {
    const f = await setup(t), count = f.io.inspect;
    if (mode === 'revoke') await f.repo.revoke(f.requester, { documentId: f.document, requestId: f.consent.id, revocationId: randomUUID() });
    if (mode === 'hold') { const h = await f.h.request('POST', '/v1/agency/retention-holds', { who: 'admin-a', headers: { 'idempotency-key': randomUUID() }, payload: { dataClass: 'document_metadata', reference: 'T2235 synthetic hold' } }); assert.equal(h.r.statusCode, 201); }
    if (mode === 'policy') await admin.query("UPDATE agency_retention_policy_drafts SET legal_basis='T2235 synthetic drift' WHERE agency_id=$1 AND id=$2", [f.agency, f.metadata.draftId]);
    if (mode === 'role') await admin.query("UPDATE memberships SET role='assistant' WHERE agency_id=$1 AND id=$2", [f.agency, f.reviewer.membershipId]);
    await assert.rejects(f.preparation.prepare(f.command)); assert.equal(f.io.inspect, count); assert.equal(f.io.remove + f.io.receipt, 0);
  }
});
test('Native request lock remains held while storage inspection awaits; revocation waits then invalidates the next preparation', async t => {
  const f = await setup(t); let enter, release;
  const entered = new Promise(r => { enter = r; }), waiting = new Promise(r => { release = r; });
  const adapter = Object.freeze({ ...f.adapter, async inspect(...args) { enter(); await waiting; return f.adapter.inspect(...args); } });
  const preparation = createDocumentFamilyEffectPreparation({ ...f.config, storageAdapter: adapter }); t.after(() => preparation.dispose());
  const pending = preparation.prepare(f.command); await entered;
  const revoking = f.repo.revoke(f.requester, { documentId: f.document, requestId: f.consent.id, revocationId: randomUUID() });
  let blocked = false;
  try {
    for (let i = 0; i < 60; i++) {
      const observed = await admin.query("SELECT 1 FROM pg_stat_activity WHERE wait_event_type='Lock' AND query LIKE '%app_revoke_document_family_consent(%' AND cardinality(pg_blocking_pids(pid))>0");
      if (observed.rowCount) { blocked = true; break; }
      await new Promise(r => setTimeout(r, 10));
    }
    assert.equal(blocked, true, 'actual revoke SQL must wait on the held source fence');
  } finally { release(); }
  assert.equal((await pending).sourceFence, 'held_until_commit');
  assert.equal((await revoking).state, 'revoked');
  await assert.rejects(f.preparation.prepare(f.command), code('CONTEXT_CHANGED'));
});
test('Native storage version mismatch, runtime retirement and early signed time never enable CAS', async t => {
  const f = await setup(t), changed = Object.freeze({ ...f.adapter, async inspect() { return { objectVersion: 'different-version', contentSha256: 'a'.repeat(64), byteSize: 37 }; } });
  const a = createDocumentFamilyEffectPreparation({ ...f.config, storageAdapter: changed }); t.after(() => a.dispose()); await assert.rejects(a.prepare(f.command), code('OBJECT_CHANGED'));
  const earlyClock = clockFor(f.agency, { observedAt: '2026-01-01T00:00:00.000000Z' }), early = createDocumentFamilyEffectPreparation({ ...f.config, clock: earlyClock });
  t.after(() => { early.dispose(); earlyClock.dispose(); }); await assert.rejects(early.prepare(f.command), code('NOT_DUE'));
  const retiredClock = clockFor(f.agency, { runtimeCurrent: async () => false }), retired = createDocumentFamilyEffectPreparation({ ...f.config, clock: retiredClock });
  t.after(() => { retired.dispose(); retiredClock.dispose(); }); const before = f.io.inspect;
  await assert.rejects(retired.prepare(f.command)); assert.equal(f.io.inspect, before);
  assert.equal(f.io.remove + f.io.receipt, 0);
});
test('Native real COMMIT followed by lost ACK discards observation, preserves consumed checkpoint and does not retry IO', async t => {
  const f = await setup(t), before = await f.facts(), calls = [];
  const pool = { async connect() { const db = await f.workers.connect(); return { async query(sql, args) { calls.push(sql); const value = await db.query(sql, args); if (sql === 'COMMIT') throw Error('synthetic lost ACK after native COMMIT'); return value; }, release(discard) { db.release(discard); } }; } };
  const preparation = createDocumentFamilyEffectPreparation({ ...f.config, pool }); t.after(() => preparation.dispose());
  await assert.rejects(preparation.prepare(f.command), code('UNAVAILABLE')); assert.equal(calls.filter(s => s === 'COMMIT').length, 1);
  assert.deepEqual(await f.facts(), before); assert.equal((await f.reservations.read({ reservationId: f.command.reservationId })).state, 'consumed'); assert.equal(f.io.remove + f.io.receipt, 0);
});
