/** Private shared fence. Work callbacks are reviewed module code, never request data or portable permissions. */
import { withPooledTransaction } from '../db/pooled-transaction.js';
import { assertDocumentBlobRemovalWorkerStorageAdapter, inspectDocumentBlobObject } from './document-blob-storage-lifecycle.js';
import { assertDocumentFamilyRetentionClock } from './document-family-retention-clock.js';
import { copyDocumentFamilyDispositionInput as copy, createDocumentFamilyDispositionPlan } from './document-family-disposition-plan.js';
import { verifyDocumentFamilyDispositionPlan } from './document-family-disposition-record.js';
import { verifyDocumentFamilyConsentRecord } from './document-family-consent.js';
import { verifyDocumentFamilyObjectIntent } from './document-family-object-journal.js';
import { verifyDocumentFamilyReservation } from './document-family-reservations.js';
import { createDocumentFamilyInventorySnapshot as snapshot } from './document-family-retention-inventory.js';

const worker = '00000000-0000-4000-8000-000000000019';
const uuid = /^[a-f0-9]{8}-[a-f0-9]{4}-[1-8][a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/;
const failures = new WeakSet();
const error = code => { const e = Object.assign(Error('Document family effect preparation is unavailable.'), { code: 'DOCUMENT_FAMILY_PREPARATION_' + code }); failures.add(e); return e; };
const bad = () => { throw error('INVALID'); };
const freeze = v => snapshot(v).inventory;
const equal = (a, b) => snapshot(a).fingerprint === snapshot(b).fingerprint;
function capture(raw) {
  const keys = ['reservationId', 'consumeEventId', 'termsFingerprint', 'runtimeLease'];
  if (!raw || ![Object.prototype, null].includes(Object.getPrototypeOf(raw))) bad();
  const own = Reflect.ownKeys(raw), out = {};
  if (keys.some(k => !own.includes(k)) || own.some(k => ![...keys, 'signal'].includes(k))) bad();
  for (const k of own) {
    const d = Object.getOwnPropertyDescriptor(raw, k);
    if (!d?.enumerable || !Object.hasOwn(d, 'value')) bad();
    if (k === 'signal') { if (d.value !== undefined && !(d.value instanceof AbortSignal)) bad(); out.signal = d.value; }
    else out[k] = copy(d.value);
  }
  if (!uuid.test(out.reservationId) || !uuid.test(out.consumeEventId) || typeof out.termsFingerprint !== 'string' || !/^[a-f0-9]{64}$/.test(out.termsFingerprint)) bad();
  return out;
}

export function createDocumentFamilyEffectFence({ pool, agencyId, storageAdapter, tenantStorageBinding, clock, current, totalTimeoutMs } = {}) {
  if (!pool || typeof pool.connect !== 'function' || typeof agencyId !== 'string' || !uuid.test(agencyId) || typeof current !== 'function'
    || !Number.isSafeInteger(totalTimeoutMs) || totalTimeoutMs < 100 || totalTimeoutMs > 30000) bad();
  assertDocumentBlobRemovalWorkerStorageAdapter(storageAdapter, { tenantStorageBinding, agencyId });
  assertDocumentFamilyRetentionClock(clock);
  const resourceId = storageAdapter.resourceId, pending = new Set();
  let disposed = false;
  const check = signal => {
    let active = false; try { active = current() === true; } catch {}
    if (disposed || !active) throw error('CONTEXT_CHANGED');
    if (signal?.aborted) throw error('ABORTED');
  };
  return Object.freeze({
    async run(raw, { objectAttempt = null, work = null } = {}) {
      if (work !== null && typeof work !== 'function') bad();
      if (objectAttempt !== null) {
        objectAttempt = freeze(copy(objectAttempt));
        if (Object.keys(objectAttempt).sort().join(',') !== 'ambiguousEventId,intentId,receiptEventId,startEventId' || Object.values(objectAttempt).some(x => typeof x !== 'string' || !uuid.test(x))) bad();
        if (new Set([objectAttempt.startEventId,objectAttempt.ambiguousEventId,objectAttempt.receiptEventId]).size !== 3) bad();
      }
      let r;
      try { r = capture(raw); } catch { bad(); }
      check(r.signal);
      const controller = new AbortController(); pending.add(controller);
      let timedOut = false;
      const forward = () => controller.abort();
      r.signal?.addEventListener('abort', forward, { once: true });
      if (r.signal?.aborted) forward();
      const timer = setTimeout(() => { timedOut = true; controller.abort(); }, totalTimeoutMs);
      const live = () => { check(controller.signal); };
      async function external(fn) {
        live();
        let listener;
        const interrupted = new Promise((_, reject) => {
          listener = () => reject(error(timedOut ? 'TIMEOUT' : 'ABORTED'));
          controller.signal.addEventListener('abort', listener, { once: true });
          if (controller.signal.aborted) listener();
        });
        try {
          const result = await Promise.race([Promise.resolve().then(() => { live(); return fn(); }), interrupted]);
          live(); return result;
        } finally { controller.signal.removeEventListener('abort', listener); }
      }
      try {
        const prepared = await withPooledTransaction(pool, async db => {
          live();
          await db.query('SET TRANSACTION ISOLATION LEVEL READ COMMITTED');
          await db.query("SET LOCAL lock_timeout='3000ms'");
          await db.query("SET LOCAL statement_timeout='10000ms'");
          await db.query("SET LOCAL idle_in_transaction_session_timeout='35000ms'");
          await db.query("SELECT set_config('ocs.agency_id',$1,true),set_config('ocs.actor_id',$2,true)", [agencyId, worker]);
          await db.query('SET LOCAL ROLE ocs_document_blob_retention_worker');
          async function query(sql, args) {
            live(); const value = (await db.query(sql, args)).rows?.[0]?.value; live(); return value;
          }
          const lockedIntent = objectAttempt ? verifyDocumentFamilyObjectIntent(await query('SELECT app_lock_document_family_object_attempt($1,$2,$3,$4,$5) value', [agencyId, objectAttempt.intentId, objectAttempt.startEventId, objectAttempt.ambiguousEventId, objectAttempt.receiptEventId]), {agencyId,intentId:objectAttempt.intentId,eventId:objectAttempt.startEventId}) : null;
          if (objectAttempt && (!lockedIntent || lockedIntent.state !== 'attempt_started' || lockedIntent.lastEvent.id !== objectAttempt.startEventId || lockedIntent.reservationId !== r.reservationId || lockedIntent.consumeEventId !== r.consumeEventId || lockedIntent.storageResourceId !== resourceId)) throw error('CONTEXT_CHANGED');
          const reservation = verifyDocumentFamilyReservation(await query('SELECT app_read_document_family_reservation($1,$2,$3) value', [agencyId, r.reservationId, r.consumeEventId]), { agencyId, reservationId: r.reservationId, eventId: r.consumeEventId });
          if (!reservation) return null;
          if (reservation.state !== 'consumed' || reservation.commandEvent?.kind !== 'consumed' || reservation.commandEvent.id !== r.consumeEventId
            || reservation.lastEvent.id !== r.consumeEventId || reservation.consentCurrent !== true || reservation.termsFingerprint !== r.termsFingerprint) throw error('CONTEXT_CHANGED');
          async function consent() {
            const row = verifyDocumentFamilyConsentRecord(await query('SELECT app_lock_document_family_consent_for_worker($1,$2,$3) value', [agencyId, reservation.documentId, reservation.consentRequestId]), { agencyId }, { documentId: reservation.documentId, requestId: reservation.consentRequestId }, 'read');
            if (!row || row.authorizationCurrent !== true || row.decision?.id !== reservation.consentDecisionId || row.terms.termsFingerprint !== r.termsFingerprint || row.terms.planId !== reservation.planId) throw error('CONTEXT_CHANGED');
            return row;
          }
          const originalConsent = await consent(), terms = originalConsent.terms;
          const record = copy(await query('SELECT app_read_document_family_disposition_plan($1,$2,$3) value', [agencyId, reservation.documentId, reservation.planId]));
          if (!record || record.id !== reservation.planId || record.agencyId !== agencyId || record.documentId !== reservation.documentId || record.planCurrent !== true) throw error('CONTEXT_CHANGED');
          const plan = verifyDocumentFamilyDispositionPlan(record.plan, { agencyId, documentId: reservation.documentId });
          if (plan.planFingerprint !== terms.planFingerprint) throw error('CONTEXT_CHANGED');
          async function context() {
            const c = copy(await query('SELECT app_document_family_disposition_context($1,$2,$3,$4) value', [agencyId, reservation.documentId, plan.evidenceId, plan.reviewId]));
            const derived = createDocumentFamilyDispositionPlan(c);
            if (derived.planningStatus !== 'eligible_for_review' || !equal(plan, derived) || c.inventory.fingerprint !== terms.inventoryFingerprint
              || c.evidence.proposal.storageResourceId !== resourceId) throw error('CONTEXT_CHANGED');
            return freeze(c);
          }
          const initial = await context(), approvedObjects = initial.evidence.proposal.objects;
          const token = await external(() => clock.sample({ reservationId: r.reservationId, consumeEventId: r.consumeEventId, terms, runtimeLease: r.runtimeLease, signal: controller.signal }));
          const clockRequest = { reservationId: r.reservationId, consumeEventId: r.consumeEventId, termsFingerprint: r.termsFingerprint, runtimeLease: r.runtimeLease, signal: controller.signal };
          const observeTime = async () => {
            const time = await external(() => clock.check(token, clockRequest));
            if (time.blobThresholdReached !== true) throw error('NOT_DUE');
            return time;
          };
          await observeTime();
          const targets = lockedIntent ? approvedObjects.filter(x => x.storageKey === lockedIntent.storageKey) : approvedObjects;
          if (lockedIntent && (targets.length !== 1 || ['objectVersion','contentSha256','byteSize'].some(k => targets[0][k] !== lockedIntent[k]))) throw error('CONTEXT_CHANGED');
          for (const object of targets) {
            const result = await external(() => inspectDocumentBlobObject(storageAdapter, object, { signal: controller.signal }));
            if (result.status !== 'matched') throw error('OBJECT_CHANGED');
          }
          const after = await context(), finalConsent = await consent();
          if (!equal(initial, after) || !equal(originalConsent, finalConsent)) throw error('CONTEXT_CHANGED');
          const time = await observeTime(); live();
          if (work) return work({ db, intent: lockedIntent, observeTime, external, signal: controller.signal, check: live });
          const value = { kind: 'ocs-document-family-effect-preparation-v1', private: true, executionAllowed: false, effectAuthorization: false, metadataErasureAllowed: false,
            state: 'prepared_observation', sourceFence: 'held_until_commit', durableIntentRecorded: false, physicalVersions: 'observations_only', metadataDisposition: 'preserve_existing_lineage',
            agencyId, documentId: reservation.documentId, reservationId: r.reservationId, consumeEventId: r.consumeEventId, planId: reservation.planId,
            termsFingerprint: r.termsFingerprint, inventoryFingerprint: terms.inventoryFingerprint, storageResourceId: resourceId, objects: approvedObjects, time };
          return freeze({ ...value, preparationFingerprint: snapshot(value).fingerprint });
        });
        live(); return prepared;
      } catch (e) {
        if (timedOut) throw error('TIMEOUT');
        check(controller.signal);
        if (failures.has(e)) throw e;
        throw error({ '42501': 'FORBIDDEN', '40001': 'CONTEXT_CHANGED', '54000': 'TOO_LARGE' }[e?.code] ?? 'UNAVAILABLE');
      } finally {
        clearTimeout(timer); r.signal?.removeEventListener('abort', forward); pending.delete(controller);
      }
    },
    dispose() { disposed = true; for (const controller of pending) controller.abort(); },
  });
}
