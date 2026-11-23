import{storageReferenceScope}from'./storage-reference-lock.js';
const guards = new WeakSet();

function invalid() {
  throw new Error('Retention object guard is invalid or unavailable.');
}

const agencyIdPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const scopedClasses = new Set(['document_blob', 'claim_export']);

/** Keep the selected retention lock open until one destructive object operation finishes. */
export function createPostgresRetentionObjectGuard({ database } = {}) {
  if (!database || typeof database.connect !== 'function') invalid();
  async function run(lockQuery, checkQuery, values, action) {
    if (typeof action !== 'function') invalid();
    const client = await database.connect();
    let transaction = false;
    let actionFailed = false;
    let destroyClient = false;
    try {
      await client.query('BEGIN');
      transaction = true;
      await client.query('SET LOCAL ROLE ocs_backup_retention_guard');
      await client.query(lockQuery, values);
      const state = await client.query(checkQuery, values);
      const allowed = state.rows?.[0]?.allowed;
      if (typeof allowed !== 'boolean') invalid();
      if (!allowed) {
        await client.query('COMMIT');
        transaction = false;
        return Object.freeze({ status: 'held' });
      }
      let value;
      try { value = await action(); }
      catch (error) { actionFailed = true; throw error; }
      await client.query('COMMIT');
      transaction = false;
      return Object.freeze({ status: 'allowed', value });
    } catch (error) {
      if (transaction) {
        try { await client.query('ROLLBACK'); }
        catch { destroyClient = true; }
      }
      if (actionFailed) throw error;
      invalid();
    } finally {
      client.release(destroyClient);
    }
  }
  const guard = Object.freeze({
    kind: 'postgres-retention-object-guard',
    runIfUnheld(action) {
      return run('SELECT app_lock_global_backup_retention()', 'SELECT app_global_backup_retention_unheld() AS allowed', [], action);
    },
    runIfScopeObjectUnreferenced({agencyId,dataClass,storageKey}={},action){
      const scope=storageReferenceScope({agencyId,storageKey});if(scope.dataClass!==dataClass)invalid();
      return run("SELECT set_config('ocs.agency_id',$1,true), $2::text AS reference_key",'SELECT app_storage_reference_removal_allowed($1::uuid,$2::text) AS allowed',[scope.agencyId,storageKey],action);
    },
    runIfScopeUnheld({ agencyId, dataClass } = {}, action) {
      if (!agencyIdPattern.test(agencyId ?? '') || !scopedClasses.has(dataClass)) invalid();
      const values = [agencyId, dataClass];
      return run('SELECT app_lock_storage_scope_retention($1::uuid,$2::text)', 'SELECT app_storage_scope_retention_unheld($1::uuid,$2::text) AS allowed', values, action);
    },
  });
  guards.add(guard);
  return guard;
}

export function assertRetentionObjectGuard(guard) {
  if (!guards.has(guard)) invalid();
  return guard;
}
