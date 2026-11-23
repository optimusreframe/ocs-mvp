import { persistBackupArtifactCatalogEvent } from './backup-catalog.js';
import { assertBackupArtifactStorageAdapter } from './backup-artifact-storage.js';
import { planBackupArtifactRetention } from './backup-catalog.js';
import { assertRetentionObjectGuard } from './retention-object-guard.js';

const MAX_BATCH_SIZE = 1000;

function invalid() {
  throw new Error('Backup retention worker dependencies or inventory are invalid or unavailable.');
}

function findArtifact(snapshot, artifactId) {
  return snapshot.artifacts.find((artifact) => artifact.id === artifactId) ?? null;
}

async function readSnapshot(catalog) {
  try { return await catalog.readSnapshot(); } catch { invalid(); }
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

async function persistRetryable(catalog, event, now, fence) {
  for (let attempt = 0; attempt < 4; attempt += 1) {
    try {
      await assertFence(fence);
      const result = await fencedMutation(fence, () => persistBackupArtifactCatalogEvent({ catalog, event, now }));
      return result;
    } catch {
      await assertFence(fence);
      const current = await readSnapshot(catalog);
      if (event.type === 'artifact_delete_started') {
        const artifact = findArtifact(current, event.artifactId);
        if (artifact?.status === 'deletion_pending' && artifact.objectVersion === event.objectVersion) return current;
      }
      if (event.type === 'artifact_delete_confirmed') {
        const artifact = findArtifact(current, event.artifactId);
        if (artifact?.status === 'deleted' && artifact.objectVersion === event.objectVersion && artifact.sha256 === event.sha256) return current;
      }
    }
  }
  invalid();
}

/** Expire only catalogued artifacts, using exact-version deletion receipts and CAS state changes. */
export async function runBackupRetentionWorker({ catalog, storage, guard, now = Date.now, batchSize = 250, fence, signal } = {}) {
  if (!catalog || typeof catalog.readSnapshot !== 'function' || typeof now !== 'function'
    || !Number.isSafeInteger(batchSize) || batchSize < 1 || batchSize > MAX_BATCH_SIZE
    || (fence !== undefined && (typeof fence.assertCurrent !== 'function' || typeof fence.commit !== 'function'))) invalid();
  try { assertBackupArtifactStorageAdapter(storage); } catch { invalid(); }
  try { assertRetentionObjectGuard(guard); } catch { invalid(); }
  await assertFence(fence);
  const timestamp = now();
  if (!Number.isSafeInteger(timestamp) || timestamp < 0) invalid();
  let snapshot = await readSnapshot(catalog);
  const initialPlan = planBackupArtifactRetention(snapshot, { now: timestamp });
  const candidates = [...initialPlan.deletionCandidates, ...initialPlan.retryCandidates].slice(0, batchSize);
  const result = { examined: 0, deleted: 0, pending: 0, skipped: 0, failed: 0, hasMore: initialPlan.deletionCandidates.length + initialPlan.retryCandidates.length > candidates.length };

  for (let candidateIndex = 0; candidateIndex < candidates.length; candidateIndex += 1) {
    if (signal?.aborted) {
      result.skipped += candidates.length - candidateIndex;
      result.hasMore = true;
      break;
    }
    result.examined += 1;
    const artifactId = candidates[candidateIndex];
    try {
      let failureCounted = false;
      let interrupted = false;
      let artifact;
      for (let attempt = 0; attempt < 4; attempt += 1) {
        if (signal?.aborted) {
          interrupted = true;
          break;
        }
        snapshot = await readSnapshot(catalog);
        artifact = findArtifact(snapshot, artifactId);
        if (!artifact || artifact.status === 'deleted' || Date.parse(artifact.retentionUntil) > timestamp) break;
        if (artifact.status === 'available') {
          snapshot = await persistRetryable(catalog, {
            type: 'artifact_delete_started', artifactId, objectVersion: artifact.objectVersion,
          }, timestamp, fence);
          artifact = findArtifact(snapshot, artifactId);
        }
        if (artifact?.status !== 'deletion_pending') break;
        if (signal?.aborted) {
          interrupted = true;
          break;
        }
        let guarded;
        try {
          await assertFence(fence);
          guarded = await guard.runIfUnheld(() => fencedMutation(fence, () => storage.removeIfUnchanged({
            artifactId, objectVersion: artifact.objectVersion, sha256: artifact.sha256,
          })));
        } catch {
          result.failed += 1;
          failureCounted = true;
          artifact = null;
          break;
        }
        if (guarded?.status === 'held') {
          artifact = null;
          break;
        }
        if (guarded?.status !== 'allowed' || !Object.hasOwn(guarded, 'value')) {
          result.failed += 1;
          failureCounted = true;
          artifact = null;
          break;
        }
        const receipt = guarded.value;
        if (receipt === false) {
          result.pending += 1;
          artifact = null;
          break;
        }
        try {
          snapshot = await persistRetryable(catalog, {
            type: 'artifact_delete_confirmed', artifactId, objectVersion: artifact.objectVersion,
            sha256: artifact.sha256, receipt,
          }, timestamp, fence);
        } catch {
          result.failed += 1;
          failureCounted = true;
          artifact = null;
          break;
        }
        artifact = findArtifact(snapshot, artifactId);
        if (artifact?.status === 'deleted') result.deleted += 1;
        else result.failed += 1;
        break;
      }
      if (interrupted) {
        result.skipped += candidates.length - candidateIndex;
        result.hasMore = true;
        break;
      }
      if (failureCounted) continue;
      if (artifact?.status === 'deleted') continue;
      if (!artifact) { result.skipped += 1; continue; }
      if (Date.parse(artifact.retentionUntil) > timestamp) { result.skipped += 1; continue; }
      if (artifact.status === 'available' || artifact.status === 'deletion_pending') result.pending += 1;
      else result.skipped += 1;
    } catch {
      result.failed += 1;
    }
  }
  return Object.freeze(result);
}
