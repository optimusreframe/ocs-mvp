import { setTimeout as delay } from 'node:timers/promises';
import { assertAgencyScopedBackupRestoreTarget, createLeasedAgencyScopedBackupRestoreTarget } from './backup-restore-worker.js';
import { assertBackupRestoreTargetLeaseAttestation } from './backup-restore-target-attestation.js';

const providers = new WeakSet();
const targetLeases = new WeakMap();
const activeScopes = new Map();
const productionProviderConfigs = new WeakMap();
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const RESOURCE_ID = /^[A-Za-z0-9][A-Za-z0-9._:-]{0,127}$/;
const MIN_LEASE_DURATION_MS = 1_000;
const MAX_LEASE_DURATION_MS = 300_000;
const MIN_OPERATION_TIMEOUT_MS = 10;
const MAX_OPERATION_TIMEOUT_MS = 1_800_000;
const MAX_CLOSE_DRAIN_MS = 60_000;
const lifecycleEventFields = new Map([
  ['target.open.timed_out', 'event,timeoutMs'],
  ['target.open.late_resource_closed', 'event'],
  ['target.renew.timed_out', 'event,generation,timeoutMs'],
  ['target.operation.started', 'event,generation'],
  ['target.operation.completed', 'event,generation'],
  ['target.operation.timed_out', 'event,generation,timeoutMs'],
  ['target.lease.renewed', 'event,generation,leaseDurationMs'],
  ['target.lease.closed', 'event,generation'],
  ['target.lease.close_retryable_failure', 'event,generation,timeoutMs'],
]);

function invalid() {
  throw new Error('Backup restore target provider is invalid or unavailable.');
}

function validScope(scope) {
  return scope && typeof scope === 'object' && !Array.isArray(scope)
    && Object.keys(scope).sort().join(',') === 'agencyId,databaseResourceId,deploymentId'
    && UUID.test(scope.agencyId ?? '') && UUID.test(scope.deploymentId ?? '')
    && RESOURCE_ID.test(scope.databaseResourceId ?? '');
}

function validLeaseRecord(value, expectedGeneration, { attestationRequired = false } = {}) {
  return value && typeof value === 'object' && !Array.isArray(value)
    && Object.keys(value).sort().join(',') === (attestationRequired
      ? 'attestation,generation,leaseDurationMs' : 'generation,leaseDurationMs')
    && Number.isSafeInteger(value.generation) && value.generation === expectedGeneration
    && Number.isSafeInteger(value.leaseDurationMs)
    && value.leaseDurationMs >= MIN_LEASE_DURATION_MS && value.leaseDurationMs <= MAX_LEASE_DURATION_MS;
}

function leaseLost() {
  const error = new Error('Backup restore target lease is no longer current.');
  error.code = 'BACKUP_RESTORE_TARGET_LEASE_LOST';
  throw error;
}

function timedOut() {
  const error = new Error('Backup restore target operation exceeded its deadline.');
  error.code = 'BACKUP_RESTORE_TARGET_OPERATION_TIMEOUT';
  return error;
}

function normalizeTimeoutPolicy(policy) {
  if (!policy || typeof policy !== 'object' || Array.isArray(policy)
    || Object.keys(policy).sort().join(',') !== 'closeDrainMs,providerCallMs,targetOperationMs'
    || !Number.isSafeInteger(policy.targetOperationMs) || policy.targetOperationMs < MIN_OPERATION_TIMEOUT_MS
    || policy.targetOperationMs > MAX_OPERATION_TIMEOUT_MS
    || !Number.isSafeInteger(policy.providerCallMs) || policy.providerCallMs < MIN_OPERATION_TIMEOUT_MS
    || policy.providerCallMs > 60_000
    || !Number.isSafeInteger(policy.closeDrainMs) || policy.closeDrainMs < MIN_OPERATION_TIMEOUT_MS
    || policy.closeDrainMs > MAX_CLOSE_DRAIN_MS) invalid();
  return Object.freeze({ targetOperationMs: policy.targetOperationMs, providerCallMs: policy.providerCallMs, closeDrainMs: policy.closeDrainMs });
}

function linkSignals(first, second) {
  if (!first) return { signal: second, dispose() {} };
  if (first === second) return { signal: first, dispose() {} };
  const controller = new AbortController();
  const abort = (signal) => { if (!controller.signal.aborted) controller.abort(signal.reason); };
  const abortFirst = () => abort(first);
  const abortSecond = () => abort(second);
  if (first.aborted) abort(first); else first.addEventListener('abort', abortFirst, { once: true });
  if (second.aborted) abort(second); else second.addEventListener('abort', abortSecond, { once: true });
  return {
    signal: controller.signal,
    dispose() {
      first.removeEventListener('abort', abortFirst);
      second.removeEventListener('abort', abortSecond);
    },
  };
}

async function waitBounded(promise, timeoutMs, onTimeout) {
  let timer;
  try {
    return await Promise.race([
      promise,
      new Promise((_, reject) => { timer = setTimeout(() => { onTimeout?.(); reject(timedOut()); }, timeoutMs); }),
    ]);
  } finally { clearTimeout(timer); }
}

/** In-memory aggregate of allowlisted provider lifecycle events; contains no scope or record identifiers. */
export function createBackupRestoreTargetLifecycleSummary() {
  const counts = new Map();
  const api = Object.freeze({
    record(event) {
      if (!event || typeof event !== 'object' || Array.isArray(event)
        || !lifecycleEventFields.has(event.event)
        || Object.keys(event).sort().join(',') !== lifecycleEventFields.get(event.event)) return false;
      for (const [key, value] of Object.entries(event)) {
        if (key === 'event') continue;
        if (!Number.isSafeInteger(value) || value < 0) return false;
      }
      counts.set(event.event, (counts.get(event.event) ?? 0) + 1);
      return true;
    },
    snapshot() {
      const events = Object.freeze(Object.fromEntries([...counts.entries()].sort(([a], [b]) => a.localeCompare(b))));
      const total = [...counts.values()].reduce((sum, value) => sum + value, 0);
      return Object.freeze({ total, events });
    },
  });
  return api;
}

/** Static provider adapter for opening one disposable target bound to one signed agency resource. */
export function createBackupRestoreTargetProviderAdapter({
  openDedicatedTarget, monotonicNow = () => performance.now(), trustedProviderKeys, attestationPolicy,
  verifyLeaseAttestation, timeoutPolicy, onLifecycleEvent,
} = {}) {
  if (typeof openDedicatedTarget !== 'function' || typeof monotonicNow !== 'function'
    || (verifyLeaseAttestation !== undefined && typeof verifyLeaseAttestation !== 'function')
    || (onLifecycleEvent !== undefined && typeof onLifecycleEvent !== 'function')
    || (verifyLeaseAttestation === undefined && (!(trustedProviderKeys instanceof Map) || !attestationPolicy
      || !Number.isSafeInteger(attestationPolicy.maxAgeMs) || attestationPolicy.maxAgeMs < 1
      || attestationPolicy.maxAgeMs > MAX_LEASE_DURATION_MS
      || (attestationPolicy.now !== undefined && typeof attestationPolicy.now !== 'function')))) invalid();
  const timeouts = normalizeTimeoutPolicy(timeoutPolicy);
  const emit = (event, fields = {}) => {
    if (!onLifecycleEvent) return;
    try { onLifecycleEvent(Object.freeze({ event, ...fields })); } catch { /* Observability must not affect restore safety. */ }
  };
  const attestationNow = attestationPolicy?.now ?? Date.now;
  const verifyLease = async (input) => {
    const verified = verifyLeaseAttestation
      ? await verifyLeaseAttestation(Object.freeze(input))
      : assertBackupRestoreTargetLeaseAttestation({
        ...input, trustedProviderKeys, now: attestationNow, maxAgeMs: Math.min(attestationPolicy.maxAgeMs, input.leaseDurationMs),
      });
    if (!verified || verified.leaseId !== input.leaseId || verified.generation !== input.generation
      || verified.leaseDurationMs !== input.leaseDurationMs || verified.providerKeyId !== input.attestation?.keyId) invalid();
    return verified;
  };
  const provider = Object.freeze({
    kind: 'ocs-backup-restore-target-provider',
    async open({ scope } = {}) {
      if (!validScope(scope)) invalid();
      const normalizedScope = Object.freeze({ ...scope, agencyId: scope.agencyId.toLowerCase(), deploymentId: scope.deploymentId.toLowerCase() });
      const scopeKey = `${normalizedScope.agencyId}:${normalizedScope.deploymentId}:${normalizedScope.databaseResourceId}`;
      if (activeScopes.has(scopeKey)) invalid();
      const opening = Object.freeze({ kind: 'opening' });
      activeScopes.set(scopeKey, opening);
      let opened;
      const openController = new AbortController();
      const openCall = Promise.resolve().then(() => openDedicatedTarget(Object.freeze({ scope: normalizedScope, signal: openController.signal })));
      let openTimedOut = false;
      try {
        opened = await waitBounded(openCall, timeouts.providerCallMs, () => {
          openTimedOut = true;
          openController.abort();
        });
      } catch {
        if (openTimedOut) {
          openCall.then(async (lateOpened) => {
            if (typeof lateOpened?.close !== 'function') return;
            try {
              await waitBounded(Promise.resolve().then(() => lateOpened.close(Object.freeze({ signal: AbortSignal.timeout(timeouts.closeDrainMs) }))), timeouts.closeDrainMs);
              if (activeScopes.get(scopeKey) === opening) activeScopes.delete(scopeKey);
              emit('target.open.late_resource_closed');
            } catch { /* Keep the reservation while cleanup of a late provider response is uncertain. */ }
          }, () => { if (activeScopes.get(scopeKey) === opening) activeScopes.delete(scopeKey); });
        } else if (activeScopes.get(scopeKey) === opening) activeScopes.delete(scopeKey);
        if (openTimedOut) emit('target.open.timed_out', { timeoutMs: timeouts.providerCallMs });
        invalid();
      }
      openController.abort();
      const closeUnleasedResource = async (resource = opened) => {
        await waitBounded(Promise.resolve().then(() => resource.close(Object.freeze({ signal: AbortSignal.timeout(timeouts.closeDrainMs) }))), timeouts.closeDrainMs);
      };
      if (!opened || typeof opened !== 'object' || Array.isArray(opened)
        || Object.keys(opened).sort().join(',') !== 'attestation,close,databaseResourceId,leaseDurationMs,leaseGeneration,leaseId,renew,target'
        || opened.databaseResourceId !== normalizedScope.databaseResourceId || typeof opened.close !== 'function'
        || typeof opened.renew !== 'function' || !validLeaseRecord({ generation: opened.leaseGeneration, leaseDurationMs: opened.leaseDurationMs }, opened.leaseGeneration)) {
        try {
          if (typeof opened?.close === 'function') await closeUnleasedResource();
          if (activeScopes.get(scopeKey) === opening) activeScopes.delete(scopeKey);
        } catch { /* Keep the reservation: the provider may still own an unclosed target. */ }
        invalid();
      }
      try {
        await waitBounded(verifyLease({
          attestation: opened.attestation, scope: normalizedScope, leaseId: opened.leaseId,
          generation: opened.leaseGeneration, leaseDurationMs: opened.leaseDurationMs,
        }), timeouts.providerCallMs);
      } catch {
        try { await closeUnleasedResource(); activeScopes.delete(scopeKey); } catch { /* Keep the reservation when provider cleanup is uncertain. */ }
        invalid();
      }
      try { assertAgencyScopedBackupRestoreTarget(opened.target, normalizedScope); } catch {
        try {
          await closeUnleasedResource();
          if (activeScopes.get(scopeKey) === opening) activeScopes.delete(scopeKey);
        } catch { /* Keep the reservation: the provider may still own an unclosed target. */ }
        invalid();
      }
      let closed = false;
      let closePromise;
      let providerCloseWork;
      let generation = opened.leaseGeneration;
      let leaseDurationMs = opened.leaseDurationMs;
      let renewedAt;
      try { renewedAt = monotonicNow(); } catch {
        try { await closeUnleasedResource(); activeScopes.delete(scopeKey); } catch {}
        invalid();
      }
      if (typeof renewedAt !== 'number' || !Number.isFinite(renewedAt) || renewedAt < 0) {
        try { await closeUnleasedResource(); activeScopes.delete(scopeKey); } catch {}
        invalid();
      }
      let expiresAt = renewedAt + leaseDurationMs;
      let renewPromise;
      let closing = false;
      const activeOperations = new Set();
      const activeControllers = new Set();
      let timedOutOperationPending = false;
      const assertCurrent = () => {
        let current;
        try { current = monotonicNow(); } catch { leaseLost(); }
        if (closed || timedOutOperationPending || typeof current !== 'number' || !Number.isFinite(current) || current >= expiresAt) leaseLost();
        return true;
      };
      let lease;
      const runWithLease = async (operation, parentSignal) => {
        if (closing || typeof operation !== 'function') leaseLost();
        assertCurrent();
        await lease.renew();
        if (closing) leaseLost();
        let operationFinished = false;
        let monitorError;
        const monitorController = new AbortController();
        const operationController = new AbortController();
        const linked = linkSignals(parentSignal, operationController.signal);
        const operationSignal = linked.signal;
        activeControllers.add(operationController);
        emit('target.operation.started', { generation });
        let operationTimer;
        let timedOutSignal;
        const work = Promise.resolve().then(() => operation(operationSignal));
        activeOperations.add(work);
        work.then(() => activeOperations.delete(work), () => activeOperations.delete(work));
        const deadline = new Promise((_, reject) => {
          operationTimer = setTimeout(() => {
            timedOutSignal = true;
            timedOutOperationPending = true;
            let nowValue;
            try { nowValue = monotonicNow(); } catch { nowValue = renewedAt; }
            expiresAt = Math.min(expiresAt, Number.isFinite(nowValue) ? nowValue : renewedAt);
            operationController.abort();
            emit('target.operation.timed_out', { generation, timeoutMs: timeouts.targetOperationMs });
            reject(timedOut());
          }, timeouts.targetOperationMs);
        });
        const monitor = (async () => {
          while (!operationFinished && !monitorController.signal.aborted) {
            let current;
            try { current = monotonicNow(); } catch { monitorError = new Error('Backup restore target lease is no longer current.'); break; }
            const remaining = expiresAt - current;
            if (!Number.isFinite(remaining) || remaining <= 0) {
              monitorError = new Error('Backup restore target lease is no longer current.');
              break;
            }
            const heartbeatMs = Math.max(1, Math.floor(leaseDurationMs / 3));
            try { await delay(Math.max(1, Math.min(heartbeatMs, remaining - 1)), undefined, { signal: monitorController.signal }); }
            catch (error) { if (error?.name === 'AbortError') return; monitorError = error; break; }
            if (operationFinished || monitorController.signal.aborted) return;
            try { await lease.renew(); } catch (error) { monitorError = error; break; }
          }
        })();
        const running = (async () => {
          try {
            const result = await Promise.race([work, deadline]);
            operationFinished = true;
            monitorController.abort();
            await monitor;
            if (monitorError) leaseLost();
            assertCurrent();
            emit('target.operation.completed', { generation });
            return result;
          } catch (error) {
            operationFinished = true;
            monitorController.abort();
            await monitor;
            if (monitorError) leaseLost();
            throw error;
          } finally {
            clearTimeout(operationTimer);
            activeControllers.delete(operationController);
            linked.dispose();
            if (timedOutSignal) {
              work.then(() => { timedOutOperationPending = false; }, () => { timedOutOperationPending = false; });
            }
          }
        })();
        activeOperations.add(running);
        running.then(() => activeOperations.delete(running), () => activeOperations.delete(running));
        return running;
      };
      const leasedTarget = createLeasedAgencyScopedBackupRestoreTarget(opened.target, normalizedScope, runWithLease);
      lease = Object.freeze({
        kind: 'ocs-backup-restore-target-lease',
        scope: normalizedScope,
        target: leasedTarget,
        get generation() { return generation; },
        get leaseDurationMs() { return leaseDurationMs; },
        assertCurrent,
        async renew() {
          assertCurrent();
          if (renewPromise) return renewPromise;
          const startingGeneration = generation;
          const priorExpiry = expiresAt;
          renewPromise = (async () => {
            let result;
            const renewController = new AbortController();
            activeControllers.add(renewController);
            const renewCall = Promise.resolve().then(() => opened.renew(Object.freeze({
              scope: normalizedScope, generation: startingGeneration, signal: renewController.signal,
            })));
            activeOperations.add(renewCall);
            renewCall.then(() => activeOperations.delete(renewCall), () => activeOperations.delete(renewCall))
              .then(() => activeControllers.delete(renewController));
            let renewalTimedOut = false;
            try {
              result = await waitBounded(renewCall, timeouts.providerCallMs, () => {
                renewalTimedOut = true;
                timedOutOperationPending = true;
                let nowValue;
                try { nowValue = monotonicNow(); } catch { nowValue = renewedAt; }
                expiresAt = Math.min(expiresAt, Number.isFinite(nowValue) ? nowValue : renewedAt);
                renewController.abort();
              });
            } catch {
              if (renewalTimedOut) {
                emit('target.renew.timed_out', { generation: startingGeneration, timeoutMs: timeouts.providerCallMs });
                renewCall.then(() => { timedOutOperationPending = false; }, () => { timedOutOperationPending = false; });
              }
              leaseLost();
            }
            let completedAt;
            try { completedAt = monotonicNow(); } catch { leaseLost(); }
            if (typeof completedAt !== 'number' || !Number.isFinite(completedAt)
              || completedAt >= priorExpiry || !validLeaseRecord(result, startingGeneration + 1, { attestationRequired: true })) leaseLost();
            const verificationCall = Promise.resolve().then(() => verifyLease({
              attestation: result.attestation, scope: normalizedScope, leaseId: opened.leaseId,
              generation: result.generation, leaseDurationMs: result.leaseDurationMs,
            }));
            activeOperations.add(verificationCall);
            verificationCall.then(() => activeOperations.delete(verificationCall), () => activeOperations.delete(verificationCall));
            try {
              await waitBounded(verificationCall, timeouts.providerCallMs);
            } catch { leaseLost(); }
            generation = result.generation;
            leaseDurationMs = result.leaseDurationMs;
            expiresAt = completedAt + leaseDurationMs;
            emit('target.lease.renewed', { generation, leaseDurationMs });
            return lease;
          })();
          try { return await renewPromise; }
          finally { renewPromise = undefined; }
        },
        async close() {
          if (closed) return;
          if (closePromise) return closePromise;
          closing = true;
          closePromise = (async () => {
            try {
              for (const controller of activeControllers) controller.abort();
              await waitBounded(Promise.allSettled([...activeOperations]), timeouts.closeDrainMs);
              if (renewPromise) { try { await renewPromise; } catch {} }
              if (!providerCloseWork) {
                providerCloseWork = Promise.resolve().then(() => opened.close(Object.freeze({ signal: AbortSignal.timeout(timeouts.closeDrainMs) })))
                  .then(() => {
                    closed = true;
                    if (activeScopes.get(scopeKey) === lease) activeScopes.delete(scopeKey);
                    emit('target.lease.closed', { generation });
                  }, (error) => {
                    providerCloseWork = undefined;
                    throw error;
                  });
              }
              await waitBounded(providerCloseWork, timeouts.closeDrainMs);
            } catch {
              closing = false;
              emit('target.lease.close_retryable_failure', { generation, timeoutMs: timeouts.closeDrainMs });
              invalid();
            }
            finally { if (!closed) closePromise = undefined; }
          })();
          return closePromise;
        },
      });
      targetLeases.set(lease, { scope: normalizedScope, isClosed: () => closed, assertCurrent });
      activeScopes.set(scopeKey, lease);
      return lease;
    },
  });
  providers.add(provider);
  return provider;
}

/** Wires lease attestation to the control plane's live per-agency key lifecycle and incident ledger. */
export function createControlPlaneBackupRestoreTargetProviderAdapter({ controlPlaneRepository, agencyId, onLifecycleEvent, timeoutPolicy, ...options } = {}) {
  if (!controlPlaneRepository || typeof controlPlaneRepository.verifyBackupRestoreTargetLeaseAttestation !== 'function'
    || !UUID.test(agencyId ?? '') || typeof onLifecycleEvent !== 'function' || !timeoutPolicy) invalid();
  const provider = createBackupRestoreTargetProviderAdapter({
    ...options,
    onLifecycleEvent,
    timeoutPolicy,
    verifyLeaseAttestation: (input) => controlPlaneRepository.verifyBackupRestoreTargetLeaseAttestation(input),
  });
  productionProviderConfigs.set(provider, Object.freeze({
    authority: 'agency-control-plane', agencyId: agencyId.toLowerCase(),
    timeoutPolicy: Object.freeze({ ...timeoutPolicy }), observerConfigured: true,
  }));
  return provider;
}

/** Reject test/local keyring adapters at production tenant-registry boundaries. */
export function assertProductionBackupRestoreTargetProvider(value, agencyId) {
  const config = productionProviderConfigs.get(value);
  if (!config || config.authority !== 'agency-control-plane' || !config.observerConfigured
    || config.agencyId !== agencyId?.toLowerCase()) invalid();
  return value;
}

export function assertBackupRestoreTargetProvider(value) {
  if (!providers.has(value)) invalid();
  return value;
}

export function assertBackupRestoreTargetLease(value, scope) {
  const state = targetLeases.get(value);
  if (!state || state.isClosed() || !validScope(scope)
    || state.scope.agencyId !== scope.agencyId.toLowerCase()
    || state.scope.deploymentId !== scope.deploymentId.toLowerCase()
    || state.scope.databaseResourceId !== scope.databaseResourceId) invalid();
  const scopeKey = `${state.scope.agencyId}:${state.scope.deploymentId}:${state.scope.databaseResourceId}`;
  if (activeScopes.get(scopeKey) !== value) invalid();
  try { state.assertCurrent(); } catch (error) {
    if (error?.code === 'BACKUP_RESTORE_TARGET_LEASE_LOST') throw error;
    invalid();
  }
  try { assertAgencyScopedBackupRestoreTarget(value.target, state.scope); } catch { invalid(); }
  return value;
}

export async function renewBackupRestoreTargetLease(value, scope) {
  assertBackupRestoreTargetLease(value, scope);
  try { await value.renew(); } catch (error) {
    if (error?.code === 'BACKUP_RESTORE_TARGET_LEASE_LOST') throw error;
    leaseLost();
  }
  assertBackupRestoreTargetLease(value, scope);
  return value;
}
