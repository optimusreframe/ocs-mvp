const agencyIdPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const documentBlobRetentionWorkerActorId = '00000000-0000-4000-8000-000000000019';

function unavailable() {
  throw new Error('Production database agency binding could not be verified.');
}

/** Verify the signed agency/database marker through the requested least-privilege runtime role. */
export async function assertProductionAgencyBinding({ database, agencyId, databaseResourceId, databaseRole = 'ocs_app', workerActorId } = {}) {
  if (!database || typeof database.connect !== 'function' || !agencyIdPattern.test(agencyId ?? '')
    || typeof databaseResourceId !== 'string' || !/^[A-Za-z0-9][A-Za-z0-9._:-]{0,127}$/.test(databaseResourceId)
    || databaseResourceId.includes('..') || !['ocs_app', 'ocs_scanner', 'ocs_policy_worker', 'ocs_portal_delivery_worker', 'ocs_provider_sync_worker', 'ocs_document_blob_retention_worker'].includes(databaseRole)
    || (databaseRole === 'ocs_document_blob_retention_worker' && workerActorId !== documentBlobRetentionWorkerActorId)
    || (databaseRole !== 'ocs_document_blob_retention_worker' && workerActorId !== undefined)) unavailable();
  let client;
  let transactionOpen = false;
  try {
    client = await database.connect();
    if (!client || typeof client.query !== 'function' || typeof client.release !== 'function') unavailable();
    await client.query('BEGIN READ ONLY');
    transactionOpen = true;
    await client.query(`SET LOCAL ROLE ${databaseRole}`);
    if (databaseRole === 'ocs_document_blob_retention_worker') {
      await client.query("SELECT set_config('ocs.agency_id',$1,true),set_config('ocs.actor_id',$2,true)", [agencyId, workerActorId]);
    } else {
      await client.query("SELECT set_config('ocs.agency_id',$1,true)", [agencyId]);
    }
    const result = databaseRole === 'ocs_scanner'
      ? await client.query('SELECT app_scanner_runtime_identity_matches($1,$2) AS matches', [agencyId, databaseResourceId])
      : databaseRole === 'ocs_policy_worker'
        ? await client.query('SELECT app_policy_worker_runtime_database_matches($1,$2) AS matches', [agencyId, databaseResourceId])
        : databaseRole === 'ocs_portal_delivery_worker'
          ? await client.query('SELECT app_portal_delivery_worker_runtime_database_matches($1,$2) AS matches', [agencyId, databaseResourceId])
        : databaseRole === 'ocs_provider_sync_worker'
          ? await client.query('SELECT app_provider_sync_worker_runtime_database_matches($1,$2) AS matches', [agencyId, databaseResourceId])
          : databaseRole === 'ocs_document_blob_retention_worker'
            ? await client.query('SELECT app_document_blob_retention_worker_runtime_database_matches($1,$2) AS matches', [agencyId, databaseResourceId])
        : await client.query(`
        SELECT a.id,a.status,i.database_resource_id
        FROM agencies a JOIN ocs_runtime_identity i ON i.agency_id=a.id AND i.singleton=true
        WHERE a.id=$1 AND a.status='active' AND i.database_resource_id=$2
      `, [agencyId, databaseResourceId]);
    await client.query('COMMIT');
    transactionOpen = false;
    if (!Array.isArray(result.rows) || result.rows.length !== 1) unavailable();
    if (databaseRole === 'ocs_scanner' || databaseRole === 'ocs_policy_worker'
      || databaseRole === 'ocs_portal_delivery_worker' || databaseRole === 'ocs_provider_sync_worker'
      || databaseRole === 'ocs_document_blob_retention_worker') {
      if (result.rows[0].matches !== true) unavailable();
    } else if (result.rows[0].id !== agencyId || result.rows[0].status !== 'active'
      || result.rows[0].database_resource_id !== databaseResourceId) unavailable();
    return Object.freeze({ agencyId, databaseResourceId, status: 'active' });
  } catch {
    if (transactionOpen && client) {
      try { await client.query('ROLLBACK'); } catch {}
    }
    unavailable();
  } finally {
    try { client?.release(); } catch {}
  }
}
