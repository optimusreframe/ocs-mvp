import { assertVerifiedTenantDeploymentProvisioning } from '../tenant-deployment-manifest.js';

const uuidPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const resourcePattern = /^[A-Za-z0-9][A-Za-z0-9._:-]{0,127}$/;

function unavailable() {
  throw new Error('Dedicated tenant database identity could not be provisioned safely.');
}

/**
 * Write the immutable identity marker into one already-created dedicated tenant database.
 * The injected resource ID must come from the infrastructure adapter that opened this target.
 * This function never creates infrastructure, loads credentials, or chooses a database.
 */
export async function provisionTenantRuntimeIdentity({ pool, tenantDeployment, targetDatabaseResourceId } = {}) {
  if (!pool || typeof pool.connect !== 'function' || !tenantDeployment?.manifest) unavailable();

  const manifest = tenantDeployment.manifest;
  let verified;
  try {
    verified = assertVerifiedTenantDeploymentProvisioning({
      verified: tenantDeployment,
      agencyId: manifest.agencyId,
      publicOrigin: manifest.publicOrigin,
      runtimeId: manifest.runtimeId,
      releaseId: manifest.releaseId,
    });
  } catch {
    unavailable();
  }
  if (verified.manifest.status !== 'provisioning'
    || !uuidPattern.test(verified.manifest.agencyId)
    || typeof targetDatabaseResourceId !== 'string'
    || !resourcePattern.test(targetDatabaseResourceId)
    || targetDatabaseResourceId.includes('..')
    || verified.manifest.resourceBindings.database !== targetDatabaseResourceId) unavailable();

  let client;
  let transactionOpen = false;
  try {
    client = await pool.connect();
    if (!client || typeof client.query !== 'function' || typeof client.release !== 'function') unavailable();
    await client.query('BEGIN');
    transactionOpen = true;
    await client.query('SELECT pg_advisory_xact_lock(hashtextextended($1,0))', [`ocs:runtime-identity:${verified.manifest.agencyId}`]);

    const current = await client.query(
      'SELECT agency_id,database_resource_id FROM ocs_runtime_identity WHERE singleton=true FOR UPDATE',
    );
    if (current.rows.length) {
      const row = current.rows[0];
      if (row.agency_id?.toLowerCase() !== verified.manifest.agencyId
        || row.database_resource_id !== targetDatabaseResourceId) unavailable();
      await client.query('COMMIT');
      transactionOpen = false;
      return Object.freeze({
        agencyId: verified.manifest.agencyId,
        databaseResourceId: targetDatabaseResourceId,
        created: false,
      });
    }

    const inserted = await client.query(`
      INSERT INTO ocs_runtime_identity(singleton,agency_id,database_resource_id)
      SELECT true,id,$2 FROM agencies WHERE id=$1 AND status='active'
      RETURNING agency_id,database_resource_id
    `, [verified.manifest.agencyId, targetDatabaseResourceId]);
    if (!Array.isArray(inserted.rows) || inserted.rows.length !== 1
      || inserted.rows[0].agency_id?.toLowerCase() !== verified.manifest.agencyId
      || inserted.rows[0].database_resource_id !== targetDatabaseResourceId) unavailable();

    await client.query('COMMIT');
    transactionOpen = false;
    return Object.freeze({
      agencyId: verified.manifest.agencyId,
      databaseResourceId: targetDatabaseResourceId,
      created: true,
    });
  } catch {
    if (transactionOpen && client) {
      try { await client.query('ROLLBACK'); } catch {}
    }
    unavailable();
  } finally {
    try { client?.release(); } catch {}
  }
}
