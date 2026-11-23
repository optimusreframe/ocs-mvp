import { createHash } from 'node:crypto';
import {
  createBackupArtifactCatalogAdapter,
  validateBackupArtifactInventorySnapshot,
} from './backup-catalog.js';

const MAX_CATALOG_BYTES = 32 * 1024 * 1024;
const OBJECT_KEY = 'ocs/backups/catalog/index.json';
const VERSION = /^[A-Za-z0-9._:-]{1,128}$/;
const backingStores = new WeakMap();

function invalid() {
  throw new Error('Backup catalog object-store contract is invalid or unavailable.');
}

function exactKeys(value, expected) {
  return value && typeof value === 'object' && !Array.isArray(value)
    && Object.keys(value).sort().join(',') === [...expected].sort().join(',');
}

function serializeSnapshot(snapshot) {
  const valid = validateBackupArtifactInventorySnapshot(snapshot);
  const bytes = Buffer.from(JSON.stringify({
    snapshotId: valid.snapshotId,
    revision: valid.revision,
    capturedAt: valid.capturedAt,
    complete: true,
    writerSetComplete: true,
    writers: valid.writers,
    artifacts: valid.artifacts,
  }), 'utf8');
  if (bytes.length > MAX_CATALOG_BYTES) invalid();
  return bytes;
}

function parseSnapshotObject(object) {
  if (!exactKeys(object, ['body', 'version', 'sha256']) || !Buffer.isBuffer(object.body)
    || object.body.length < 1 || object.body.length > MAX_CATALOG_BYTES
    || !VERSION.test(object.version ?? '') || !/^[a-f0-9]{64}$/.test(object.sha256 ?? '')) invalid();
  const digest = createHash('sha256').update(object.body).digest('hex');
  if (digest !== object.sha256) invalid();
  const text = object.body.toString('utf8');
  if (!Buffer.from(text, 'utf8').equals(object.body)) invalid();
  let snapshot;
  try { snapshot = JSON.parse(text); } catch { invalid(); }
  validateBackupArtifactInventorySnapshot(snapshot);
  return snapshot;
}

/**
 * Compose a durable catalog over an injected object store. The provider must implement
 * atomic write-if-version (null means create-if-absent) and immutable object versions.
 * This constructor does not select a provider, read credentials, or make requests.
 */
export function createObjectStoreBackupCatalogAdapter({ objectStore } = {}) {
  if (!objectStore || typeof objectStore.read !== 'function' || typeof objectStore.writeIfVersion !== 'function') invalid();
  const readSnapshotWithVersion = async () => {
    let object;
    try { object = await objectStore.read({ key: OBJECT_KEY }); } catch { invalid(); }
    if (object === null) return null;
    const snapshot = parseSnapshotObject(object);
    return { snapshot, version: object.version };
  };
  const adapter = createBackupArtifactCatalogAdapter({
    async readSnapshot() {
      const current = await readSnapshotWithVersion();
      if (!current) invalid();
      return current.snapshot;
    },
    async compareAndSwapSnapshot(expectedRevision, nextSnapshot) {
      const current = await readSnapshotWithVersion();
      if (!current || current.snapshot.revision !== expectedRevision) return false;
      const body = serializeSnapshot(nextSnapshot);
      const sha256 = createHash('sha256').update(body).digest('hex');
      let written;
      try {
        written = await objectStore.writeIfVersion({ key: OBJECT_KEY, expectedVersion: current.version, body, sha256 });
      } catch { invalid(); }
      if (written !== true && written !== false) invalid();
      return written;
    },
  });
  backingStores.set(adapter, Object.freeze({ objectStore }));
  return adapter;
}

/** One-time bootstrap, safe against concurrent initializers. */
export async function initializeObjectStoreBackupCatalog(adapter, snapshot) {
  const backing = adapter && backingStores.get(adapter);
  if (!backing) invalid();
  const body = serializeSnapshot(snapshot);
  const sha256 = createHash('sha256').update(body).digest('hex');
  let initialized;
  try {
    initialized = await backing.objectStore.writeIfVersion({ key: OBJECT_KEY, expectedVersion: null, body, sha256 });
  } catch { invalid(); }
  if (initialized !== true && initialized !== false) invalid();
  return initialized;
}

export const BACKUP_CATALOG_OBJECT_KEY = OBJECT_KEY;
