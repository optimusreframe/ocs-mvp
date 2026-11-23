import { runBackupWorker } from './backup-worker.js';
import { runBackupRetentionWorker } from './backup-retention-worker.js';
import { runBackupRestoreWorker } from './backup-restore-worker.js';
import { selectBackupEncryptionKey } from './backup-keyring.js';
import { assertBackupArtifactStorageAdapter } from './backup-artifact-storage.js';
import { assertBackupWorkerLeaseAdapter } from './backup-worker-lease.js';
import { assertRetentionObjectGuard } from './retention-object-guard.js';
import { assertBackupRestoreSessionLedger } from './backup-restore-session-ledger.js';

const compositions = new WeakMap();

function invalid() {
  throw new Error('Backup worker composition is incomplete or invalid.');
}

function exactKeys(value, expected) {
  return value && typeof value === 'object' && !Array.isArray(value)
    && Object.keys(value).sort().join(',') === [...expected].sort().join(',');
}

function assertCatalog(catalog) {
  if (catalog?.kind !== 'backup-artifact-catalog' || typeof catalog.readSnapshot !== 'function'
    || typeof catalog.compareAndSwapSnapshot !== 'function') invalid();
}

function assertBackupSettings(settings) {
  if (!exactKeys(settings, ['source', 'storage', 'catalog', 'keyRing', 'writerId', 'retentionMs', 'now'])
    || settings.source?.kind !== 'backup-source' || typeof settings.source.createDump !== 'function'
    || !/^[A-Za-z0-9._:-]{1,96}$/.test(settings.writerId ?? '')
    || !Number.isSafeInteger(settings.retentionMs) || settings.retentionMs < 60_000
    || settings.retentionMs > 365 * 24 * 60 * 60 * 1000
    || (settings.now !== undefined && typeof settings.now !== 'function')) invalid();
  try {
    assertBackupArtifactStorageAdapter(settings.storage);
    assertCatalog(settings.catalog);
    selectBackupEncryptionKey(settings.keyRing);
  } catch { invalid(); }
}

function assertRetentionSettings(settings) {
  if (!exactKeys(settings, ['storage', 'catalog', 'guard', 'now'])
    || (settings.now !== undefined && typeof settings.now !== 'function')) invalid();
  try {
    assertBackupArtifactStorageAdapter(settings.storage);
    assertCatalog(settings.catalog);
    assertRetentionObjectGuard(settings.guard);
  } catch { invalid(); }
}

function assertRestoreSettings(settings) {
  if (!exactKeys(settings, ['storage', 'catalog', 'keyRing', 'target', 'scope', 'sessionLedger', 'sessionTtlMs', 'now'])) invalid();
  try {
    assertBackupArtifactStorageAdapter(settings.storage);
    assertCatalog(settings.catalog);
    selectBackupEncryptionKey(settings.keyRing);
  } catch { invalid(); }
  if (!settings.target || typeof settings.target !== 'object' || !settings.scope
    || !exactKeys(settings.scope, ['agencyId', 'deploymentId', 'databaseResourceId'])
    || !/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(settings.scope.agencyId ?? '')
    || !/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(settings.scope.deploymentId ?? '')
    || !/^[A-Za-z0-9][A-Za-z0-9._:-]{0,127}$/.test(settings.scope.databaseResourceId ?? '')
    || !Number.isSafeInteger(settings.sessionTtlMs) || settings.sessionTtlMs < 60_000 || settings.sessionTtlMs > 86_400_000
    || (settings.now !== undefined && typeof settings.now !== 'function')) invalid();
  try { assertBackupRestoreSessionLedger(settings.sessionLedger); } catch { invalid(); }
}

/** Compose worker libraries over explicitly supplied adapters; this never resolves providers or credentials. */
export function createBackupWorkerComposition({ lease, backup, retention, restore, close } = {}) {
  try { assertBackupWorkerLeaseAdapter(lease); } catch { invalid(); }
  assertBackupSettings(backup);
  assertRetentionSettings(retention);
  assertRestoreSettings(restore);
  if (typeof close !== 'function') invalid();

  const composition = Object.freeze({
    kind: 'ocs-backup-worker-composition',
    lease,
    close,
    async backup({ artifactId, fence, signal }) {
      return runBackupWorker({ ...backup, artifactId, fence, ...(signal ? { signal } : {}) });
    },
    async retention({ batchSize, fence, signal }) {
      return runBackupRetentionWorker({ ...retention, batchSize, fence, ...(signal ? { signal } : {}) });
    },
    async restore({ artifactId, fence, signal }) {
      return runBackupRestoreWorker({ ...restore, artifactId, fence, ...(signal ? { signal } : {}) });
    },
  });
  compositions.set(composition, Object.freeze({ ...restore.scope }));
  return composition;
}

export function assertBackupWorkerComposition(value) {
  if (!compositions.has(value)) invalid();
  return value;
}

/** Ensure the restore target inside a branded composition matches its signed deployment scope. */
export function assertBackupWorkerCompositionScope(value, expectedScope) {
  const scope = value && typeof value === 'object' ? compositions.get(value) : undefined;
  if (!scope || !expectedScope || scope.agencyId !== expectedScope.agencyId
    || scope.deploymentId !== expectedScope.deploymentId
    || scope.databaseResourceId !== expectedScope.databaseResourceId) invalid();
  return value;
}
