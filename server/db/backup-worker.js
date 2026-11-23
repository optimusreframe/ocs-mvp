import { createHash } from 'node:crypto';
import { decryptBackupArtifact, encryptBackupArtifactWithKeyRing } from './backup-envelope.js';
import { persistBackupArtifactCatalogEvent } from './backup-catalog.js';
import { selectBackupEncryptionKey } from './backup-keyring.js';
import { assertBackupArtifactStorageAdapter, assertVerifiedBackupArtifactObject } from './backup-artifact-storage.js';

const MAX_ARTIFACT_BYTES = 256 * 1024 * 1024;
const VERSION = /^[A-Za-z0-9._:-]{1,128}$/;
const ARTIFACT_ID = /^[a-f0-9-]{36}$/;

function invalid() {
  throw new Error('Backup worker dependencies or artifact state are invalid or unavailable.');
}

function assertNotAborted(signal) {
  if (!signal?.aborted) return;
  const error = new Error('Backup worker was interrupted.');
  error.code = 'BACKUP_WORKER_INTERRUPTED';
  throw error;
}

function digest(bytes) {
  return createHash('sha256').update(bytes).digest('hex');
}

function metadataForObject(value) {
  if (!value || typeof value !== 'object' || Array.isArray(value)
    || Object.keys(value).sort().join(',') !== 'artifactId,byteSize,createdAt,keyId,retentionUntil,sha256'
    || !ARTIFACT_ID.test(value.artifactId ?? '') || !/^[A-Za-z0-9._-]{1,32}$/.test(value.keyId ?? '')
    || typeof value.createdAt !== 'string' || !Number.isFinite(Date.parse(value.createdAt))
    || new Date(value.createdAt).toISOString() !== value.createdAt
    || typeof value.retentionUntil !== 'string' || !Number.isFinite(Date.parse(value.retentionUntil))
    || new Date(value.retentionUntil).toISOString() !== value.retentionUntil
    || Date.parse(value.retentionUntil) < Date.parse(value.createdAt)
    || !Number.isSafeInteger(value.byteSize) || value.byteSize < 1 || value.byteSize > MAX_ARTIFACT_BYTES + 64
    || !/^[a-f0-9]{64}$/.test(value.sha256 ?? '')) invalid();
  return Object.freeze({ ...value });
}

async function readAndVerifyObject(storage, artifactId, keyRing) {
  let object;
  try { object = await storage.read({ artifactId }); } catch { invalid(); }
  if (object === null) return null;
  try {
    if (!object || typeof object !== 'object' || Array.isArray(object)
      || Object.keys(object).sort().join(',') !== 'body,metadata,version'
      || !Buffer.isBuffer(object.body) || object.body.length < 1 || object.body.length > MAX_ARTIFACT_BYTES + 64
      || !VERSION.test(object.version ?? '')) invalid();
    const metadata = metadataForObject(object.metadata);
    try { assertVerifiedBackupArtifactObject(object, artifactId); } catch { invalid(); }
    if (metadata.artifactId !== artifactId || metadata.byteSize !== object.body.length || metadata.sha256 !== digest(object.body)) invalid();
    let plaintext;
    try { plaintext = decryptBackupArtifact(object.body, keyRing, { expectedKeyId: metadata.keyId }); } catch { invalid(); }
    plaintext.fill(0);
    return Object.freeze({ metadata, version: object.version });
  } finally {
    object?.body?.fill?.(0);
  }
}

function catalogArtifact(metadata, version) {
  return Object.freeze({
    id: metadata.artifactId,
    keyId: metadata.keyId,
    status: 'available',
    createdAt: metadata.createdAt,
    retentionUntil: metadata.retentionUntil,
    byteSize: metadata.byteSize,
    sha256: metadata.sha256,
    objectVersion: version,
  });
}

function eventAlreadyApplied(snapshot, event) {
  if (event.type === 'writer_observed') {
    return snapshot.writers.some((writer) => writer.id === event.writer.id
      && writer.status === event.writer.status && writer.activeKeyId === event.writer.activeKeyId
      && writer.observedAt === event.writer.observedAt);
  }
  if (event.type === 'artifact_recorded') {
    return snapshot.artifacts.some((artifact) => artifact.id === event.artifact.id
      && artifact.status === 'available' && artifact.keyId === event.artifact.keyId
      && artifact.objectVersion === event.artifact.objectVersion && artifact.sha256 === event.artifact.sha256
      && artifact.byteSize === event.artifact.byteSize && artifact.createdAt === event.artifact.createdAt
      && artifact.retentionUntil === event.artifact.retentionUntil);
  }
  return false;
}

async function assertFence(fence) {
  if (fence === undefined) return;
  if (!fence || typeof fence.assertCurrent !== 'function') invalid();
  try { await fence.assertCurrent(); } catch { invalid(); }
}

async function fencedMutation(fence, action) {
  if (fence === undefined) return action();
  if (typeof fence.commit !== 'function') invalid();
  await assertFence(fence);
  let result;
  try { result = await fence.commit(action); } catch { invalid(); }
  await assertFence(fence);
  return result;
}

async function commitEvent(catalog, event, now, fence) {
  for (let attempt = 0; attempt < 4; attempt += 1) {
    try {
      await assertFence(fence);
      const result = await fencedMutation(fence, () => persistBackupArtifactCatalogEvent({ catalog, event, now }));
      return result;
    } catch {
      await assertFence(fence);
      let snapshot;
      try { snapshot = await catalog.readSnapshot(); } catch { invalid(); }
      if (eventAlreadyApplied(snapshot, event)) return snapshot;
    }
  }
  invalid();
}

function catalogEntry(snapshot, artifactId) {
  return snapshot.artifacts.find((item) => item.id === artifactId) ?? null;
}

function assertCatalogObjectMatches(entry, object) {
  if (entry.keyId !== object.metadata.keyId || entry.objectVersion !== object.version
    || entry.sha256 !== object.metadata.sha256 || entry.byteSize !== object.metadata.byteSize
    || entry.createdAt !== object.metadata.createdAt || entry.retentionUntil !== object.metadata.retentionUntil) invalid();
}

/**
 * Run one bounded backup task. Source, object storage and catalog are injected; this module
 * never opens a DB connection, starts a listener, loads credentials or chooses a provider.
 * Production composition must supply reviewed adapters and a stable task/artifact ID.
 */
export async function runBackupWorker({
  source,
  storage,
  catalog,
  keyRing,
  writerId,
  artifactId,
  retentionMs,
  heartbeatIntervalMs = 20_000,
  fence,
  signal,
  now = Date.now,
} = {}) {
  if (source?.kind !== 'backup-source' || typeof source.createDump !== 'function'
    || !catalog || typeof catalog.readSnapshot !== 'function'
    || !/^[A-Za-z0-9._:-]{1,96}$/.test(writerId ?? '') || !ARTIFACT_ID.test(artifactId)
    || !Number.isSafeInteger(retentionMs) || retentionMs < 60_000 || retentionMs > 365 * 24 * 60 * 60 * 1000
    || !Number.isSafeInteger(heartbeatIntervalMs) || heartbeatIntervalMs < 1 || heartbeatIntervalMs > 30_000
      || typeof now !== 'function' || (fence !== undefined && (typeof fence.assertCurrent !== 'function' || typeof fence.commit !== 'function'))) invalid();
  try { assertBackupArtifactStorageAdapter(storage); } catch { invalid(); }
  assertNotAborted(signal);
  const selectedKey = selectBackupEncryptionKey(keyRing);
  let active = false;
  let plainDump;
  let encrypted;
  let heartbeatTimer;
  let heartbeatQueue = Promise.resolve();
  let heartbeatFailure = null;
  const timestamp = () => {
    const value = now();
    if (!Number.isSafeInteger(value) || value < 0 || value > 8_640_000_000_000_000 - retentionMs) invalid();
    return value;
  };
  const recordWriter = (status, observedAt) => ({
    type: 'writer_observed',
    writer: { id: writerId, status, activeKeyId: selectedKey.keyId, observedAt: new Date(observedAt).toISOString() },
  });
  try {
    const startedAt = timestamp();
    await commitEvent(catalog, recordWriter('active', startedAt), startedAt, fence);
    active = true;
    heartbeatTimer = setInterval(() => {
      heartbeatQueue = heartbeatQueue.then(async () => {
        if (heartbeatFailure) return;
        const heartbeatAt = timestamp();
        await commitEvent(catalog, recordWriter('active', heartbeatAt), heartbeatAt, fence);
      }).catch(() => { heartbeatFailure = new Error('Backup worker heartbeat failed.'); });
    }, heartbeatIntervalMs);
    heartbeatTimer.unref?.();

    const assertHeartbeat = async () => {
      await heartbeatQueue;
      if (heartbeatFailure) invalid();
      await assertFence(fence);
    };

    const existingObject = await readAndVerifyObject(storage, artifactId, keyRing);
    await assertHeartbeat();
    let currentSnapshot = await catalog.readSnapshot();
    let artifact = catalogEntry(currentSnapshot, artifactId);
    if (existingObject) {
      if (artifact) assertCatalogObjectMatches(artifact, existingObject);
      else {
        const record = { type: 'artifact_recorded', artifact: catalogArtifact(existingObject.metadata, existingObject.version) };
        currentSnapshot = await commitEvent(catalog, record, timestamp(), fence);
        artifact = catalogEntry(currentSnapshot, artifactId);
      }
      if (!artifact || artifact.status !== 'available') invalid();
      return Object.freeze({ artifactId, keyId: artifact.keyId, sha256: artifact.sha256, byteSize: artifact.byteSize, objectVersion: artifact.objectVersion, catalogRevision: currentSnapshot.revision, recovered: true });
    }
    if (artifact) invalid();

    await assertFence(fence);
    assertNotAborted(signal);
    try { plainDump = await source.createDump({ maxBytes: MAX_ARTIFACT_BYTES, ...(signal ? { signal } : {}) }); } catch (error) { if (signal?.aborted) assertNotAborted(signal); invalid(); }
    assertNotAborted(signal);
    await assertHeartbeat();
    if (!Buffer.isBuffer(plainDump) || plainDump.length < 1 || plainDump.length > MAX_ARTIFACT_BYTES) invalid();
    encrypted = encryptBackupArtifactWithKeyRing(plainDump, keyRing);
    plainDump.fill(0);
    plainDump = null;
    const createdAtMs = timestamp();
    const metadata = Object.freeze({
      artifactId,
      keyId: selectedKey.keyId,
      createdAt: new Date(createdAtMs).toISOString(),
      retentionUntil: new Date(createdAtMs + retentionMs).toISOString(),
      byteSize: encrypted.length,
      sha256: digest(encrypted),
    });
    metadataForObject(metadata);
    let stored;
    const uploadBody = Buffer.from(encrypted);
    try {
      assertNotAborted(signal);
      await assertFence(fence);
      stored = await fencedMutation(fence, () => storage.putIfAbsent({ artifactId, body: uploadBody, metadata }));
    } catch { invalid(); }
    finally { uploadBody.fill(0); }
    if (stored !== true && stored !== false) invalid();
    const verified = await readAndVerifyObject(storage, artifactId, keyRing);
    await assertHeartbeat();
    if (!verified || !stored && verified.metadata.sha256 !== metadata.sha256) invalid();
    if (verified.metadata.sha256 !== metadata.sha256 || verified.metadata.keyId !== metadata.keyId
      || verified.metadata.createdAt !== metadata.createdAt
      || verified.metadata.retentionUntil !== metadata.retentionUntil
      || verified.metadata.byteSize !== metadata.byteSize) invalid();
    const event = { type: 'artifact_recorded', artifact: catalogArtifact(verified.metadata, verified.version) };
    currentSnapshot = await commitEvent(catalog, event, timestamp(), fence);
    artifact = catalogEntry(currentSnapshot, artifactId);
    if (!artifact) invalid();
    assertCatalogObjectMatches(artifact, verified);
    return Object.freeze({ artifactId, keyId: artifact.keyId, sha256: artifact.sha256, byteSize: artifact.byteSize, objectVersion: artifact.objectVersion, catalogRevision: currentSnapshot.revision, recovered: !stored });
  } finally {
    if (heartbeatTimer) clearInterval(heartbeatTimer);
    await heartbeatQueue;
    if (plainDump) plainDump.fill(0);
    if (encrypted) encrypted.fill(0);
    if (active) {
      const stoppedAt = timestamp();
      if (fence === undefined) await commitEvent(catalog, recordWriter('stopped', stoppedAt), stoppedAt);
      else {
        let stillCurrent = true;
        try { await assertFence(fence); } catch { stillCurrent = false; }
        if (stillCurrent) await commitEvent(catalog, recordWriter('stopped', stoppedAt), stoppedAt, fence);
      }
    }
  }
}
