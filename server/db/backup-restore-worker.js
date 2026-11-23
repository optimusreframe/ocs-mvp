import { createHash, randomUUID } from 'node:crypto';
import { decryptBackupArtifact } from './backup-envelope.js';
import { validateBackupArtifactInventorySnapshot } from './backup-catalog.js';
import { assertBackupArtifactStorageAdapter, assertVerifiedBackupArtifactObject } from './backup-artifact-storage.js';
import { assertBackupRestoreSessionLedger } from './backup-restore-session-ledger.js';

const MAX_ARTIFACT_BYTES = 256 * 1024 * 1024;
const ARTIFACT_ID = /^[a-f0-9-]{36}$/;
const VERSION = /^[A-Za-z0-9._:-]{1,128}$/;
const HASH = /^[a-f0-9]{64}$/;
const restoreTargets = new WeakSet();
const scopedRestoreTargets = new WeakMap();
const restoreCleanupReceipts = new WeakMap();

function invalid() {
  throw new Error('Backup restore worker target or artifact is invalid or unavailable.');
}

function hash(value) {
  return createHash('sha256').update(value).digest('hex');
}

function createRestoreCleanupReceipt({ artifactId, sessionId, scope }) {
  const receipt = Object.freeze({
    artifactId, sessionId, agencyId: scope.agencyId,
    deploymentId: scope.deploymentId, databaseResourceId: scope.databaseResourceId, removed: true,
  });
  restoreCleanupReceipts.set(receipt, Object.freeze({ artifactId, sessionId, ...scope }));
  return receipt;
}

/** Build a restore target explicitly scoped to a disposable environment. */
export function createDisposableBackupRestoreTarget(input = {}) {
  if (!input || typeof input !== 'object' || Array.isArray(input)
    || Object.keys(input).sort().join(',') !== 'restore,verify'
    || typeof input.restore !== 'function' || typeof input.verify !== 'function') invalid();
  const { restore, verify } = input;
  const target = Object.freeze({ kind: 'disposable-backup-restore-target', restore, verify });
  restoreTargets.add(target);
  return target;
}

/** Build a restore target pinned to one agency's dedicated database resource. */
export function createAgencyScopedBackupRestoreTarget(input = {}) {
  if (!input || typeof input !== 'object' || Array.isArray(input)
    || Object.keys(input).sort().join(',') !== 'agencyId,cleanup,databaseResourceId,deploymentId,prepare,restore,verify'
    || !/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(input.agencyId ?? '')
    || !/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(input.deploymentId ?? '')
    || !/^[A-Za-z0-9][A-Za-z0-9._:-]{0,127}$/.test(input.databaseResourceId ?? '')
    || typeof input.prepare !== 'function' || typeof input.restore !== 'function'
    || typeof input.verify !== 'function' || typeof input.cleanup !== 'function') invalid();
  const scope = Object.freeze({
    agencyId: input.agencyId.toLowerCase(), deploymentId: input.deploymentId.toLowerCase(), databaseResourceId: input.databaseResourceId,
  });
  const target = Object.freeze({
    kind: 'agency-scoped-backup-restore-target',
    prepare: input.prepare, restore: input.restore, verify: input.verify,
    async cleanup(request) {
      if (!request || typeof request !== 'object' || Array.isArray(request)
        || !['artifactId,sessionId', 'artifactId,sessionHandle,sessionId', 'artifactId,sessionId,signal', 'artifactId,sessionHandle,sessionId,signal'].includes(Object.keys(request).sort().join(','))
        || !/^[a-f0-9-]{36}$/i.test(request.artifactId ?? '') || !/^[a-f0-9-]{36}$/i.test(request.sessionId ?? '')
        || (request.sessionHandle !== undefined && !/^[A-Za-z0-9._:-]{1,128}$/.test(request.sessionHandle))
        || (request.signal !== undefined && (!request.signal || typeof request.signal.aborted !== 'boolean'
          || typeof request.signal.addEventListener !== 'function'))) invalid();
      let providerResult;
      try {
        const { signal, ...cleanupRequest } = request;
        providerResult = await input.cleanup(Object.freeze({ ...cleanupRequest, ...(signal ? { signal } : {}) }));
      } catch { invalid(); }
      if (!providerResult || typeof providerResult !== 'object' || Array.isArray(providerResult)
        || Object.keys(providerResult).join(',') !== 'removed' || providerResult.removed !== true) invalid();
      return createRestoreCleanupReceipt({ artifactId: request.artifactId, sessionId: request.sessionId, scope });
    },
  });
  restoreTargets.add(target);
  scopedRestoreTargets.set(target, scope);
  return target;
}

function assertTargetScope(target, scope) {
  if (scope === undefined) {
    if (scopedRestoreTargets.has(target)) invalid();
    return;
  }
  const actual = scopedRestoreTargets.get(target);
  if (!actual || !scope || typeof scope !== 'object' || Array.isArray(scope)
    || Object.keys(scope).sort().join(',') !== 'agencyId,databaseResourceId,deploymentId'
    || actual.agencyId !== scope.agencyId?.toLowerCase()
    || actual.deploymentId !== scope.deploymentId?.toLowerCase()
    || actual.databaseResourceId !== scope.databaseResourceId) invalid();
}

export function assertAgencyScopedBackupRestoreTarget(target, scope) {
  if (!restoreTargets.has(target) || !scopedRestoreTargets.has(target) || typeof target.cleanup !== 'function') invalid();
  assertTargetScope(target, scope);
  return target;
}

/** Rewrap a branded target so every operation is fenced by its renewable provider lease. */
export function createLeasedAgencyScopedBackupRestoreTarget(target, scope, runWithLease) {
  try { assertAgencyScopedBackupRestoreTarget(target, scope); } catch { invalid(); }
  if (typeof runWithLease !== 'function') invalid();
  const withSignal = (input, signal) => input && typeof input === 'object' && !Array.isArray(input)
    ? { ...input, ...(signal ? { signal } : {}) }
    : input;
  const leasedTarget = Object.freeze({
    kind: 'agency-scoped-backup-restore-target',
    prepare: (input) => runWithLease((signal) => target.prepare(withSignal(input, signal)), input?.signal),
    restore: (input) => runWithLease((signal) => target.restore(withSignal(input, signal)), input?.signal),
    verify: (input) => runWithLease((signal) => target.verify(withSignal(input, signal)), input?.signal),
    cleanup: (input) => runWithLease((signal) => target.cleanup(withSignal(input, signal)), input?.signal),
  });
  restoreTargets.add(leasedTarget);
  scopedRestoreTargets.set(leasedTarget, scopedRestoreTargets.get(target));
  return leasedTarget;
}

function assertNotAborted(signal) {
  if (!signal?.aborted) return;
  const error = new Error('Backup restore was cancelled.');
  error.code = 'BACKUP_WORKER_INTERRUPTED';
  throw error;
}

function assertRestoreHandle(value) {
  return typeof value === 'string' && /^[A-Za-z0-9._:-]{1,128}$/.test(value);
}

export function assertAgencyScopedBackupRestoreCleanupReceipt(value, { artifactId, sessionId, scope } = {}) {
  const attested = restoreCleanupReceipts.get(value);
  const keys = 'agencyId,artifactId,databaseResourceId,deploymentId,removed,sessionId';
  const matches = attested && value && typeof value === 'object' && !Array.isArray(value)
    && Object.keys(value).sort().join(',') === keys && value.removed === true
    && attested.artifactId === artifactId && value.artifactId === artifactId
    && attested.sessionId === sessionId && value.sessionId === sessionId
    && attested.agencyId === scope?.agencyId?.toLowerCase() && value.agencyId === attested.agencyId
    && attested.deploymentId === scope?.deploymentId?.toLowerCase() && value.deploymentId === attested.deploymentId
    && attested.databaseResourceId === scope?.databaseResourceId && value.databaseResourceId === attested.databaseResourceId;
  if (!matches) invalid();
  return true;
}

/** Restore only a catalogued, authenticated artifact to a composed disposable target. */
export async function runBackupRestoreWorker({ artifactId, storage, catalog, keyRing, target, scope, sessionLedger, sessionTtlMs, now = Date.now, fence, signal } = {}) {
  if (!ARTIFACT_ID.test(artifactId ?? '') || !catalog || typeof catalog.readSnapshot !== 'function'
    || !target || !restoreTargets.has(target) || (fence !== undefined
      && (typeof fence.assertCurrent !== 'function' || typeof fence.commit !== 'function'))) invalid();
  assertTargetScope(target, scope);
  if (scopedRestoreTargets.has(target)) {
    try { assertBackupRestoreSessionLedger(sessionLedger); } catch { invalid(); }
    if (!Number.isSafeInteger(sessionTtlMs) || sessionTtlMs < 60_000 || sessionTtlMs > 86_400_000 || typeof now !== 'function') invalid();
  }
  assertNotAborted(signal);
  const assertFence = async () => {
    if (fence === undefined) return;
    try { await fence.assertCurrent(); } catch { invalid(); }
  };
  const fencedMutation = async (action) => {
    if (fence === undefined) return action();
    await assertFence();
    try { return await fence.commit(action); } catch { invalid(); }
  };
  try { assertBackupArtifactStorageAdapter(storage); } catch { invalid(); }
  let snapshot;
  try { snapshot = validateBackupArtifactInventorySnapshot(await catalog.readSnapshot()); } catch { invalid(); }
  assertNotAborted(signal);
  const artifact = snapshot.artifacts?.find((item) => item.id === artifactId);
  if (!artifact || artifact.status !== 'available' || !VERSION.test(artifact.objectVersion ?? '') || !HASH.test(artifact.sha256 ?? '')) invalid();
  let object;
  try { object = await storage.read({ artifactId }); } catch { invalid(); }
  if (!object) invalid();
  try {
    try { assertVerifiedBackupArtifactObject(object, artifactId); } catch { invalid(); }
    if (Object.keys(object).sort().join(',') !== 'body,metadata,version'
      || object.metadata.keyId !== artifact.keyId || object.metadata.createdAt !== artifact.createdAt
      || object.metadata.retentionUntil !== artifact.retentionUntil || object.metadata.byteSize !== artifact.byteSize
      || object.metadata.sha256 !== artifact.sha256 || object.version !== artifact.objectVersion
      || object.body.length !== artifact.byteSize || object.body.length > MAX_ARTIFACT_BYTES + 64
      || hash(object.body) !== artifact.sha256) invalid();
    let plaintext;
    assertNotAborted(signal);
    try { plaintext = decryptBackupArtifact(object.body, keyRing, { expectedKeyId: object.metadata.keyId }); } catch { invalid(); }
    if (!Buffer.isBuffer(plaintext) || plaintext.length < 1 || plaintext.length > MAX_ARTIFACT_BYTES) {
      plaintext?.fill?.(0);
      invalid();
    }
    try {
      let restoreHandle;
      let sessionHandle;
      let sessionId;
      try {
        if (scopedRestoreTargets.has(target)) {
          assertNotAborted(signal);
          const scopeValue = scopedRestoreTargets.get(target);
          sessionId = randomUUID();
          const currentTime = now();
          if (!Number.isSafeInteger(currentTime) || currentTime < 0 || !Number.isSafeInteger(currentTime + sessionTtlMs)) invalid();
          try {
            const registered = await sessionLedger.registerIntent({
              sessionId, ...scopeValue, artifactId, expiresAt: new Date(currentTime + sessionTtlMs).toISOString(),
            });
            if (!registered) invalid();
          } catch { invalid(); }
          assertNotAborted(signal);
          try { sessionHandle = await target.prepare({ ...scopeValue, artifactId, sessionId, ...(signal ? { signal } : {}) }); } catch { invalid(); }
          if (!assertRestoreHandle(sessionHandle)) invalid();
          try { await sessionLedger.markPrepared({ sessionId, sessionHandle }); } catch { invalid(); }
        }
        assertNotAborted(signal);
        try { restoreHandle = await fencedMutation(() => target.restore({ artifactId, dump: plaintext, ...(sessionId ? { sessionId } : {}), ...(sessionHandle ? { sessionHandle } : {}), ...(signal ? { signal } : {}) })); }
        catch (error) { if (error?.code === 'BACKUP_WORKER_INTERRUPTED') throw error; invalid(); }
        assertNotAborted(signal);
        await assertFence();
        if (!assertRestoreHandle(restoreHandle)) invalid();
        let verification;
        try { await assertFence(); assertNotAborted(signal); verification = await target.verify({ artifactId, restoreHandle, ...(sessionId ? { sessionId } : {}), ...(sessionHandle ? { sessionHandle } : {}), ...(signal ? { signal } : {}) }); }
        catch (error) { if (error?.code === 'BACKUP_WORKER_INTERRUPTED') throw error; invalid(); }
        assertNotAborted(signal);
      await assertFence();
      if (!verification || typeof verification !== 'object' || Array.isArray(verification)
        || Object.keys(verification).sort().join(',') !== 'recordFingerprint,rowCount,schemaFingerprint,tableCount'
        || !HASH.test(verification.schemaFingerprint ?? '') || !HASH.test(verification.recordFingerprint ?? '')
        || !Number.isSafeInteger(verification.tableCount) || verification.tableCount < 1
        || !Number.isSafeInteger(verification.rowCount) || verification.rowCount < 0) invalid();
        return Object.freeze({
          artifactId,
          objectVersion: object.version,
          sha256: artifact.sha256,
          tableCount: verification.tableCount,
          rowCount: verification.rowCount,
          schemaFingerprint: verification.schemaFingerprint,
          recordFingerprint: verification.recordFingerprint,
          restored: true,
        });
      } finally {
        if (sessionId !== undefined) {
          let receipt;
          try { receipt = await target.cleanup({ artifactId, sessionId, ...(sessionHandle ? { sessionHandle } : {}) }); } catch { invalid(); }
          try { assertAgencyScopedBackupRestoreCleanupReceipt(receipt, { artifactId, sessionId, scope: scopedRestoreTargets.get(target) }); } catch { invalid(); }
          try { await sessionLedger.markRemoved({ sessionId, removedAt: new Date(now()).toISOString() }); } catch { invalid(); }
        }
      }
    } finally {
      plaintext.fill(0);
    }
  } finally {
    object.body?.fill?.(0);
  }
}
