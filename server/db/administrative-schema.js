import { fileURLToPath } from 'node:url';
import { applyMigrationsFromDirectory } from './migration-runner.js';
import { inspectHistoricalMigrationRoles } from './historical-role-inspection.js';
import { migrateControlPlaneDatabase } from '../control-plane/migrate-control-plane.js';
export { inspectAdministrativeLedger } from './administrative-ledger-inspection.js';

const tenantDirectory = fileURLToPath(new URL('./migrations/', import.meta.url));
const tenantLock = 'ocs:schema-migrations';

/** Explicit administrative operation only. No DSN discovery, database creation,
 * startup hook, or execution approval is supplied by this library. */
export async function prepareAdministrativeSchema({ pool, schema } = {}) {
  if (!pool || typeof pool.connect !== 'function' || !['tenant', 'control-plane'].includes(schema)) {
    throw new TypeError('Administrative schema preparation requires an explicit pool and known schema.');
  }
  if (schema === 'control-plane') return migrateControlPlaneDatabase({ pool });
  const client = await pool.connect();
  let locked = false;
  let discard = false;
  try {
    if (typeof client?.query !== 'function' || typeof client?.release !== 'function') {
      throw new TypeError('Administrative schema preparation requires a dedicated pooled connection.');
    }
    await client.query('SELECT pg_advisory_lock(hashtextextended($1,0))', [tenantLock]);
    locked = true;
    return await applyMigrationsFromDirectory(client, tenantDirectory);
  } catch (error) {
    discard = true;
    throw error;
  } finally {
    if (locked) {
      try { await client.query('SELECT pg_advisory_unlock(hashtextextended($1,0))', [tenantLock]); }
      catch { discard = true; }
    }
    try { client?.release(discard); } catch {}
  }
}

export async function inspectAdministrativeRoles({ pool } = {}) {
  return inspectHistoricalMigrationRoles({ pool });
}
