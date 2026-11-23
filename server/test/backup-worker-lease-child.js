import { createPersistentBackupObjectStore } from './fixtures/persistent-backup-object-store.js';
import { createBackupWorkerLeaseAdapter } from '../db/backup-worker-lease.js';

const [root, mode] = process.argv.slice(2);
const store = await createPersistentBackupObjectStore(root);
const lease = createBackupWorkerLeaseAdapter({ store: store.leaseStore, leaseMs: 300, heartbeatMs: 100 });
if (mode === 'hold') {
  await lease.runExclusive({ jobId: 'crash-recovery', mode: 'backup' }, async (fence) => {
    await fence.commit(async () => {
      process.stdout.write(`${fence.generation}\n`);
      setInterval(() => {}, 1_000);
      await new Promise(() => {});
    });
  });
} else if (mode === 'acquire') {
  const generation = await lease.runExclusive({ jobId: 'crash-recovery', mode: 'backup' }, async (fence) => fence.generation);
  process.stdout.write(`${generation}\n`);
} else {
  process.exitCode = 64;
}
