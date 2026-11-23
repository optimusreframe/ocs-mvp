import { persistBackupArtifactCatalogEvent } from '../db/backup-catalog.js';
import { createBackupArtifactStorageAdapter } from '../db/backup-artifact-storage.js';
import { createObjectStoreBackupCatalogAdapter } from '../db/backup-catalog-object-store.js';
import { createPersistentBackupObjectStore } from './fixtures/persistent-backup-object-store.js';

const [root, operation, writerId] = process.argv.slice(2);
const store = await createPersistentBackupObjectStore(root);
const catalog = createObjectStoreBackupCatalogAdapter({ objectStore: store.catalogStore });
if (operation === 'write-writer') {
  let committed = false;
  for (let attempt = 0; attempt < 4 && !committed; attempt += 1) {
    const now = Date.now();
    try {
      await persistBackupArtifactCatalogEvent({
        catalog,
        now,
        event: { type: 'writer_observed', writer: { id: writerId, status: 'stopped', activeKeyId: 'backup-v1', observedAt: new Date(now).toISOString() } },
      });
      committed = true;
    } catch (error) {
      if (!error.message.includes('changed; retry from a fresh snapshot') || attempt === 3) throw error;
    }
  }
  process.stdout.write('writer-written');
} else if (operation === 'inspect') {
  const snapshot = await catalog.readSnapshot();
  const artifactStorage = createBackupArtifactStorageAdapter(store.artifactOperations);
  const artifactId = process.env.OCS_BACKUP_FIXTURE_ARTIFACT_ID;
  const object = artifactId ? await artifactStorage.read({ artifactId }) : null;
  process.stdout.write(JSON.stringify({
    revision: snapshot.revision,
    writers: snapshot.writers.map((writer) => writer.id).sort(),
    artifactCount: snapshot.artifacts.length,
    artifactVersion: object?.version ?? null,
    artifactHash: object?.metadata.sha256 ?? null,
  }));
} else {
  throw new Error('Unknown child operation.');
}
