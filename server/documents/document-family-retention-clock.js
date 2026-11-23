/** Authenticated time observations only. No consent, effect grant or storage IO. */
import { createPublicKey, KeyObject, randomBytes, verify } from 'node:crypto';
import { hrtime } from 'node:process';
import { verifyDocumentFamilyAuthorizationTerms } from './document-family-authorization-model.js';
import { copyDocumentFamilyDispositionInput as copy } from './document-family-disposition-plan.js';
import { createDocumentFamilyInventorySnapshot as snapshot } from './document-family-retention-inventory.js';

const clockInstances = new WeakSet();
export function assertDocumentFamilyRetentionClock(clock) {
  if (!clockInstances.has(clock)) throw TypeError('A configured private family retention clock is required.');
  return clock;
}

const uuid = /^[a-f0-9]{8}-[a-f0-9]{4}-[1-8][a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/;
const sha = /^[a-f0-9]{64}$/;
const name = /^[A-Za-z0-9][A-Za-z0-9:._/-]{0,127}$/;
const failures = new WeakSet();
const failure = code => {
  const error = Object.assign(new Error('Document family retention time is unavailable.'), { code: 'DOCUMENT_FAMILY_CLOCK_' + code });
  failures.add(error); return error;
};
const invalid = () => { throw failure('INVALID'); };
const frozen = value => snapshot(value).inventory;
const canonical = value => JSON.stringify(frozen(value));
function record(value, keys, optional = []) {
  if (!value || ![Object.prototype, null].includes(Object.getPrototypeOf(value))) invalid();
  const own = Reflect.ownKeys(value);
  if (keys.some(k => !own.includes(k)) || own.some(k => ![...keys, ...optional].includes(k))) invalid();
  const out = {};
  for (const k of own) {
    const d = Object.getOwnPropertyDescriptor(value, k);
    if (!d?.enumerable || !Object.hasOwn(d, 'value')) invalid();
    out[k] = d.value;
  }
  return out;
}
function identifier(v) { if (typeof v !== 'string' || !uuid.test(v)) invalid(); return v; }
function integer(v, min, max) { if (!Number.isSafeInteger(v) || v < min || v > max) invalid(); return v; }
function timestamp(value) {
  if (typeof value !== 'string' || !/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{6}Z$/.test(value) || value.startsWith('0000')) invalid();
  const millis = Date.parse(value);
  if (!Number.isFinite(millis) || new Date(millis).toISOString() !== value.slice(0, 23) + 'Z') invalid();
  return BigInt(millis) * 1000n + BigInt(value.slice(23, 26));
}
function fromMicros(value) {
  // Floor division also preserves pre-1970 fractional timestamps.
  const millis = value >= 0n ? value / 1000n : (value - 999n) / 1000n;
  const tail = value - millis * 1000n;
  const iso = new Date(Number(millis)).toISOString();
  const out = iso.slice(0, -1) + String(tail).padStart(3, '0') + 'Z';
  timestamp(out);
  return out;
}
function lease(raw, agencyId) {
  const v = copy(raw);
  record(v, ['agencyId', 'deploymentId', 'workerKind', 'workerRuntimeId', 'deploymentGeneration', 'leaseId', 'generation', 'leaseDurationMs']);
  for (const k of ['agencyId', 'deploymentId', 'workerRuntimeId', 'leaseId']) identifier(v[k]);
  if (v.agencyId !== agencyId || v.workerKind !== 'document-blob-retention') invalid();
  integer(v.deploymentGeneration, 1, Number.MAX_SAFE_INTEGER);
  integer(v.generation, 1, Number.MAX_SAFE_INTEGER);
  integer(v.leaseDurationMs, 300, 300000);
  return frozen(v);
}
function signalValue(value) { if (value !== undefined && !(value instanceof AbortSignal)) invalid(); return value; }
function pinnedKeys(raw) {
  if (!(raw instanceof Map) || raw.size < 1 || raw.size > 16) invalid();
  const keys = new Map(), seen = new Set();
  for (const [keyId, value] of raw) {
    if (typeof keyId !== 'string' || !/^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/.test(keyId)) invalid();
    if (!(value instanceof KeyObject) && (typeof value !== 'string' || !value.startsWith('-----BEGIN PUBLIC KEY-----\n'))) invalid();
    const key = value instanceof KeyObject ? value : createPublicKey(value);
    if (key.type !== 'public' || key.asymmetricKeyType !== 'ed25519') invalid();
    const fingerprint = key.export({ type: 'spki', format: 'der' }).toString('hex');
    if (seen.has(fingerprint)) invalid();
    seen.add(fingerprint); keys.set(keyId, key);
  }
  return keys;
}

export function createDocumentFamilyRetentionClock({
  agencyId, authorityId, resourceId, trustedPublicKeys, readSignedTime, assertRuntimeLeaseCurrent, current,
  maxRoundTripMs, maxSampleAgeMs, maxUncertaintyMicros, monotonicNow = () => hrtime.bigint(),
} = {}) {
  identifier(agencyId);
  if (![authorityId, resourceId].every(x => typeof x === 'string' && name.test(x))
    || ![readSignedTime, assertRuntimeLeaseCurrent, current, monotonicNow].every(x => typeof x === 'function')) invalid();
  integer(maxRoundTripMs, 1, 30000); integer(maxSampleAgeMs, 1, 300000); integer(maxUncertaintyMicros, 0, 60000000);
  let keys;
  try { keys = pinnedKeys(trustedPublicKeys); } catch { invalid(); }
  const samples = new WeakMap();
  let disposed = false, lastTick;
  const tick = () => {
    let at;
    try { at = monotonicNow(); } catch { disposed = true; throw failure('CONTEXT_CHANGED'); }
    if (typeof at !== 'bigint' || at < 0n || lastTick !== undefined && at < lastTick) {
      disposed = true; throw failure('CONTEXT_CHANGED');
    }
    lastTick = at; return at;
  };
  const live = signal => {
    if (signal?.aborted) throw failure('ABORTED');
    let value = false;
    try { value = current() === true; } catch {}
    if (disposed || !value) throw failure('CONTEXT_CHANGED');
  };
  async function bounded(fn, signal, milliseconds) {
    live(signal);
    const controller = new AbortController();
    let timer, listener;
    try {
      const stopped = new Promise((_, reject) => {
        const stop = code => { controller.abort(); reject(failure(code)); };
        listener = () => stop('ABORTED');
        signal?.addEventListener('abort', listener, { once: true });
        timer = setTimeout(() => stop('TIMEOUT'), milliseconds);
      });
      // The rejection handler installed by race also owns a late adapter rejection.
      const result = await Promise.race([Promise.resolve().then(() => { live(signal); return fn(controller.signal); }), stopped]);
      live(signal); return result;
    } finally {
      clearTimeout(timer); signal?.removeEventListener('abort', listener);
    }
  }
  const runtimeCurrent = async (runtimeLease, signal, timeout) => {
    if (await bounded(s => assertRuntimeLeaseCurrent(runtimeLease, { signal: s }), signal, timeout) !== true) throw failure('CONTEXT_CHANGED');
  };
  function decode(raw, challenge) {
    const r = record(raw, ['keyId', 'payload', 'signature']);
    if (typeof r.keyId !== 'string' || !keys.has(r.keyId) || !Buffer.isBuffer(r.payload) || r.payload.length < 2 || r.payload.length > 8192
      || !Buffer.isBuffer(r.signature) || r.signature.length !== 64) invalid();
    const payload = Buffer.from(r.payload), signature = Buffer.from(r.signature);
    if (!verify(null, payload, keys.get(r.keyId), signature)) invalid();
    const text = new TextDecoder('utf-8', { fatal: true }).decode(payload), value = JSON.parse(text);
    record(value, ['kind', 'authorityId', 'resourceId', 'nonce', 'scope', 'observedAt', 'uncertaintyMicros']);
    if (canonical(value) !== text || value.kind !== 'ocs-document-family-retention-clock-response-v1'
      || value.authorityId !== authorityId || value.resourceId !== resourceId || value.nonce !== challenge.nonce
      || canonical(value.scope) !== canonical(challenge.scope)) invalid();
    const at = timestamp(value.observedAt);
    integer(value.uncertaintyMicros, 0, maxUncertaintyMicros);
    return frozen({ keyId: r.keyId, observedAt: value.observedAt, uncertaintyMicros: value.uncertaintyMicros,
      lowerBoundAt: fromMicros(at - BigInt(value.uncertaintyMicros)) });
  }
  const safe = async fn => {
    try { return await fn(); } catch (e) {
      if (failures.has(e)) throw e;
      throw failure('UNAVAILABLE');
    }
  };
  const clock = Object.freeze({
    sample(raw) { return safe(async () => {
      const r = record(raw, ['reservationId', 'consumeEventId', 'terms', 'runtimeLease'], ['signal']);
      const reservationId = identifier(r.reservationId), consumeEventId = identifier(r.consumeEventId);
      const terms = frozen(verifyDocumentFamilyAuthorizationTerms(r.terms)), runtimeLease = lease(r.runtimeLease, agencyId), signal = signalValue(r.signal);
      if (terms.agencyId !== agencyId) invalid();
      live(signal); await runtimeCurrent(runtimeLease, signal, maxRoundTripMs); live(signal);
      const started = tick();
      const scope = frozen({ agencyId, documentId: terms.documentId, reservationId, consumeEventId, termsFingerprint: terms.termsFingerprint, runtimeLease });
      const challenge = frozen({ kind: 'ocs-document-family-retention-clock-challenge-v1', authorityId, resourceId, nonce: randomBytes(32).toString('hex'), scope });
      const rawEnvelope = await bounded(s => readSignedTime(challenge, { signal: s }), signal, maxRoundTripMs);
      const observation = decode(rawEnvelope, challenge);
      await runtimeCurrent(runtimeLease, signal, maxRoundTripMs); live(signal);
      const elapsed = tick() - started;
      if (elapsed > BigInt(maxRoundTripMs) * 1000000n || elapsed > BigInt(maxSampleAgeMs) * 1000000n) throw failure('EXPIRED');
      const token = Object.freeze({ kind: 'ocs-document-family-retention-clock-sample' });
      samples.set(token, { started, scope, observation, blobAt: timestamp(terms.blobEligibleCandidateAt), metadataAt: timestamp(terms.metadataReviewCandidateAt) });
      return token;
    }); },
    check(token, raw) { return safe(async () => {
      const r = record(raw, ['reservationId', 'consumeEventId', 'termsFingerprint', 'runtimeLease'], ['signal']);
      const expected = frozen({ reservationId: identifier(r.reservationId), consumeEventId: identifier(r.consumeEventId), termsFingerprint: r.termsFingerprint, runtimeLease: lease(r.runtimeLease, agencyId) });
      if (typeof expected.termsFingerprint !== 'string' || !sha.test(expected.termsFingerprint)) invalid();
      const signal = signalValue(r.signal), sample = samples.get(token);
      if (!sample || Object.keys(expected).some(k => canonical(expected[k]) !== canonical(sample.scope[k]))) invalid();
      const fresh = () => {
        live(signal);
        if (tick() - sample.started > BigInt(maxSampleAgeMs) * 1000000n) throw failure('EXPIRED');
      };
      fresh(); await runtimeCurrent(expected.runtimeLease, signal, maxRoundTripMs); fresh();
      const lower = timestamp(sample.observation.lowerBoundAt);
      return frozen({ kind: 'ocs-document-family-retention-time-observation-v1', private: true, executionAllowed: false,
        effectAuthorization: false, metadataErasureAllowed: false, authorityId, resourceId, scope: sample.scope, ...sample.observation,
        blobThresholdReached: lower >= sample.blobAt, metadataReviewThresholdReached: lower >= sample.metadataAt });
    }); },
    dispose() { disposed = true; },
  });
  clockInstances.add(clock);
  return clock;
}
