import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { applyMigrationsFromDirectory } from '../db/migration-runner.js';

const migrationDirectory = fileURLToPath(new URL('./migrations/', import.meta.url));
const lockKey = 'ocs-control-plane-schema-migrations-v1';

/** Apply the control-plane schema only through an explicitly supplied control-plane pool. */
export async function migrateControlPlaneDatabase({ pool, directory = migrationDirectory } = {}) {
  if (!pool || typeof pool.connect !== 'function' || typeof directory !== 'string' || !path.isAbsolute(directory)) {
    throw new TypeError('Control-plane migrations require a dedicated pool and absolute migration directory.');
  }
  const client = await pool.connect();
  let lockAcquired = false;
  let discardClient = false;
  try {
    await client.query('SELECT pg_advisory_lock(hashtextextended($1, 0))', [lockKey]);
    lockAcquired = true;
    return await applyMigrationsFromDirectory(client, directory);
  } catch (error) {
    discardClient = true;
    throw error;
  } finally {
    if (lockAcquired) {
      try { await client.query('SELECT pg_advisory_unlock(hashtextextended($1, 0))', [lockKey]); }
      catch { discardClient = true; }
    }
    client.release(discardClient);
  }
}
