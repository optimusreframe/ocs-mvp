import {
  assertBackupArtifactDeletionReceipt,
  consumeBackupArtifactDeletionReceipt,
} from './backup-artifact-storage.js';

const KEY_ID = /^[A-Za-z0-9._-]{1,32}$/;
const ARTIFACT_ID = /^[a-f0-9-]{36}$/;
const WRITER_ID = /^[A-Za-z0-9._:-]{1,96}$/;
const VERSION = /^[A-Za-z0-9._:-]{1,128}$/;
const HASH = /^[a-f0-9]{64}$/;
const MAX_ARTIFACTS = 100_000;
const MAX_WRITERS = 256;
const MAX_SNAPSHOT_AGE_MS = 60_000;
const MAX_EVIDENCE_AGE_MS = 30_000;
const retirementTokens = new WeakMap();
const trustedCatalogAdapters = new WeakSet();

function invalid() {
  throw new Error('Backup artifact catalog contract is invalid or incomplete.');
}

function isoTime(value) {
  if (typeof value !== 'string') return null;
  const time = Date.parse(value);
  if (!Number.isFinite(time) || new Date(time).toISOString() !== value) return null;
  return time;
}

function exactKeys(value, expected) {
  return value && typeof value === 'object' && !Array.isArray(value)
    && Object.keys(value).sort().join(',') === [...expected].sort().join(',');
}

/** Bind trusted storage operations during process composition; never accept plain lookalike objects. */
export function createBackupArtifactCatalogAdapter({ readSnapshot, compareAndSwapSnapshot } = {}) {
  if (typeof readSnapshot !== 'function' || typeof compareAndSwapSnapshot !== 'function') invalid();
  const adapter = Object.freeze({
    kind: 'backup-artifact-catalog',
    readSnapshot,
    compareAndSwapSnapshot,
  });
  trustedCatalogAdapters.add(adapter);
  return adapter;
}

/** Validate a complete point-in-time index with no file paths or customer data. */
export function validateBackupArtifactInventorySnapshot(snapshot) {
  if (!exactKeys(snapshot, ['snapshotId', 'revision', 'capturedAt', 'complete', 'writerSetComplete', 'writers', 'artifacts'])
    || !ARTIFACT_ID.test(snapshot.snapshotId ?? '')
    || !Number.isSafeInteger(snapshot.revision) || snapshot.revision < 1
    || !Number.isFinite(isoTime(snapshot.capturedAt))
    || snapshot.complete !== true || snapshot.writerSetComplete !== true
    || !Array.isArray(snapshot.writers) || snapshot.writers.length < 1 || snapshot.writers.length > MAX_WRITERS
    || !Array.isArray(snapshot.artifacts) || snapshot.artifacts.length > MAX_ARTIFACTS) invalid();
  const capturedAt = isoTime(snapshot.capturedAt);
  const writerIds = new Set();
  const writers = snapshot.writers.map((writer) => {
    if (!exactKeys(writer, ['id', 'status', 'activeKeyId', 'observedAt'])
      || !WRITER_ID.test(writer.id ?? '') || writerIds.has(writer.id)
      || !['active', 'stopped'].includes(writer.status)
      || !KEY_ID.test(writer.activeKeyId ?? '')) invalid();
    const observedAt = isoTime(writer.observedAt);
    if (!Number.isFinite(observedAt) || observedAt > capturedAt
      || (writer.status === 'active' && capturedAt - observedAt > MAX_SNAPSHOT_AGE_MS)) invalid();
    writerIds.add(writer.id);
    return Object.freeze({ id: writer.id, status: writer.status, activeKeyId: writer.activeKeyId, observedAt: writer.observedAt });
  });
  const artifactIds = new Set();
  const artifacts = snapshot.artifacts.map((artifact) => {
    if (!exactKeys(artifact, ['id', 'keyId', 'status', 'createdAt', 'retentionUntil', 'byteSize', 'sha256', 'objectVersion'])
      || !ARTIFACT_ID.test(artifact.id ?? '') || artifactIds.has(artifact.id)
      || !KEY_ID.test(artifact.keyId ?? '') || !['available', 'deletion_pending', 'deleted'].includes(artifact.status)
      || !Number.isSafeInteger(artifact.byteSize) || artifact.byteSize < 1
      || !HASH.test(artifact.sha256 ?? '') || !VERSION.test(artifact.objectVersion ?? '')) invalid();
    const createdAt = isoTime(artifact.createdAt);
    const retentionUntil = isoTime(artifact.retentionUntil);
    if (!Number.isFinite(createdAt) || !Number.isFinite(retentionUntil) || createdAt > capturedAt || retentionUntil < createdAt) invalid();
    artifactIds.add(artifact.id);
    return Object.freeze({ ...artifact });
  });
  return Object.freeze({
    snapshotId: snapshot.snapshotId,
    revision: snapshot.revision,
    capturedAt: snapshot.capturedAt,
    writers: Object.freeze(writers),
    artifacts: Object.freeze(artifacts),
  });
}

/** List eligible expiry work; pending deletes remain visible until provider confirmation. */
export function planBackupArtifactRetention(snapshot, { now = Date.now() } = {}) {
  const inventory = validateBackupArtifactInventorySnapshot(snapshot);
  if (!Number.isSafeInteger(now) || now < 0) throw new TypeError('Backup retention clock is invalid.');
  const expired = inventory.artifacts.filter((artifact) => isoTime(artifact.retentionUntil) <= now);
  return Object.freeze({
    snapshotId: inventory.snapshotId,
    revision: inventory.revision,
    deletionCandidates: Object.freeze(expired.filter((artifact) => artifact.status === 'available').map((artifact) => artifact.id)),
    retryCandidates: Object.freeze(expired.filter((artifact) => artifact.status === 'deletion_pending').map((artifact) => artifact.id)),
  });
}

/** Apply one reviewed catalog event; storage adapters must persist it with revision CAS. */
export function applyBackupArtifactCatalogEvent(snapshot, event, { now = Date.now() } = {}) {
  const inventory = validateBackupArtifactInventorySnapshot(snapshot);
  if (!Number.isSafeInteger(now) || now < isoTime(inventory.capturedAt)
    || inventory.revision === Number.MAX_SAFE_INTEGER
    || !event || typeof event !== 'object' || Array.isArray(event)) invalid();
  const writers = [...inventory.writers];
  const artifacts = [...inventory.artifacts];
  if (exactKeys(event, ['type', 'writer']) && event.type === 'writer_observed') {
    const { writer } = event;
    if (!exactKeys(writer, ['id', 'status', 'activeKeyId', 'observedAt'])
      || !WRITER_ID.test(writer.id ?? '') || !['active', 'stopped'].includes(writer.status)
      || !KEY_ID.test(writer.activeKeyId ?? '') || writer.observedAt !== new Date(now).toISOString()) invalid();
    const index = writers.findIndex((current) => current.id === writer.id);
    if (index < 0 && writers.length >= MAX_WRITERS) invalid();
    if (index < 0) writers.push(Object.freeze({ ...writer }));
    else writers[index] = Object.freeze({ ...writer });
  } else if (exactKeys(event, ['type', 'artifact']) && event.type === 'artifact_recorded') {
    const { artifact } = event;
    if (!exactKeys(artifact, ['id', 'keyId', 'status', 'createdAt', 'retentionUntil', 'byteSize', 'sha256', 'objectVersion'])
      || artifact.status !== 'available' || !Number.isFinite(isoTime(artifact.createdAt)) || isoTime(artifact.createdAt) > now
      || artifacts.some((current) => current.id === artifact.id) || artifacts.length >= MAX_ARTIFACTS) invalid();
    const valid = validateBackupArtifactInventorySnapshot({
      snapshotId: inventory.snapshotId, revision: inventory.revision, capturedAt: new Date(now).toISOString(),
      complete: true, writerSetComplete: true, writers, artifacts: [...artifacts, artifact],
    });
    artifacts.push(valid.artifacts.at(-1));
  } else if (exactKeys(event, ['type', 'artifactId', 'objectVersion']) && event.type === 'artifact_delete_started') {
    const index = artifacts.findIndex((artifact) => artifact.id === event.artifactId);
    const artifact = artifacts[index];
    if (!artifact || artifact.status !== 'available' || artifact.objectVersion !== event.objectVersion
      || isoTime(artifact.retentionUntil) > now) invalid();
    artifacts[index] = Object.freeze({ ...artifact, status: 'deletion_pending' });
  } else if (exactKeys(event, ['type', 'artifactId', 'objectVersion', 'sha256', 'receipt']) && event.type === 'artifact_delete_confirmed') {
    const index = artifacts.findIndex((artifact) => artifact.id === event.artifactId);
    const artifact = artifacts[index];
    if (!artifact || artifact.status !== 'deletion_pending' || artifact.objectVersion !== event.objectVersion
      || artifact.sha256 !== event.sha256 || isoTime(artifact.retentionUntil) > now) invalid();
    try { assertBackupArtifactDeletionReceipt(event.receipt, { artifactId: event.artifactId, objectVersion: event.objectVersion, sha256: event.sha256 }); }
    catch { invalid(); }
    artifacts[index] = Object.freeze({ ...artifact, status: 'deleted' });
  } else invalid();
  return Object.freeze({
    snapshotId: inventory.snapshotId,
    revision: inventory.revision + 1,
    capturedAt: new Date(now).toISOString(),
    complete: true,
    writerSetComplete: true,
    writers: Object.freeze(writers),
    artifacts: Object.freeze(artifacts),
  });
}

/**
 * Persist an event through an injected durable adapter with atomic revision CAS.
 * No provider is selected here; CAS conflicts are surfaced for caller-controlled retry.
 */
export async function persistBackupArtifactCatalogEvent({ catalog, event, now = Date.now() } = {}) {
  if (!catalog || !trustedCatalogAdapters.has(catalog)) invalid();
  let current;
  try { current = validateBackupArtifactInventorySnapshot(await catalog.readSnapshot()); } catch { invalid(); }
  const next = applyBackupArtifactCatalogEvent({
    ...current, complete: true, writerSetComplete: true,
  }, event, { now });
  let committed;
  try { committed = await catalog.compareAndSwapSnapshot(current.revision, next); } catch { invalid(); }
  if (committed !== true) throw new Error('Backup artifact catalog changed; retry from a fresh snapshot.');
  if (event.type === 'artifact_delete_confirmed') {
    try { consumeBackupArtifactDeletionReceipt(event.receipt, { artifactId: event.artifactId, objectVersion: event.objectVersion, sha256: event.sha256 }); }
    catch { invalid(); }
  }
  return next;
}

/** Issue unforgeable, short-lived evidence only from a complete trusted catalog read. */
export async function issueBackupKeyRetirementEvidence({ catalog, keyIds, now = Date.now() } = {}) {
  if (!catalog || !trustedCatalogAdapters.has(catalog)
    || !Array.isArray(keyIds) || !keyIds.length || keyIds.length > 8
    || keyIds.some((keyId) => !KEY_ID.test(keyId ?? '')) || new Set(keyIds).size !== keyIds.length
    || !Number.isSafeInteger(now) || now < 0) invalid();
  let rawSnapshot;
  try { rawSnapshot = await catalog.readSnapshot(); } catch { invalid(); }
  const snapshot = validateBackupArtifactInventorySnapshot(rawSnapshot);
  const capturedAt = isoTime(snapshot.capturedAt);
  if (now < capturedAt || now - capturedAt > MAX_SNAPSHOT_AGE_MS) invalid();
  for (const keyId of keyIds) {
    if (snapshot.writers.some((writer) => writer.status === 'active' && writer.activeKeyId === keyId)
      || snapshot.artifacts.some((artifact) => artifact.keyId === keyId && artifact.status !== 'deleted')) invalid();
  }
  const evidence = Object.freeze({
    snapshotId: snapshot.snapshotId,
    revision: snapshot.revision,
    keyIds: Object.freeze([...keyIds].sort()),
    issuedAt: new Date(now).toISOString(),
  });
  retirementTokens.set(evidence, { keyIds: new Set(keyIds), expiresAt: now + MAX_EVIDENCE_AGE_MS, used: false });
  return evidence;
}

/** Internal transition guard: the evidence is bound to the exact removed versions and consumed once. */
export function consumeBackupKeyRetirementEvidence(evidence, keyIds, now = Date.now()) {
  const token = evidence && typeof evidence === 'object' ? retirementTokens.get(evidence) : null;
  if (!token || token.used || !Number.isSafeInteger(now) || now < 0 || now > token.expiresAt
    || !Array.isArray(keyIds) || keyIds.length !== token.keyIds.size
    || keyIds.some((keyId) => !token.keyIds.has(keyId))) invalid();
  token.used = true;
  return evidence;
}

