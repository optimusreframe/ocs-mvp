import {
  assertVerifiedTenantDeploymentProvisioning,
  verifyTenantDeploymentManifestEnvelope,
} from '../tenant-deployment-manifest.js';
import { provisionTenantRuntimeIdentity } from './tenant-runtime-identity-provisioner.js';

function unavailable() {
  throw new Error('Dedicated tenant database identity could not be provisioned safely.');
}

/** Verify the control-plane signature before asking an injected adapter to open the declared DB. */
export async function provisionTenantRuntimeIdentityFromControlPlane({
  envelope,
  trustedPublicKeys,
  databaseAdapter,
  provision = provisionTenantRuntimeIdentity,
} = {}) {
  if (!envelope || typeof envelope !== 'object'
    || !(trustedPublicKeys instanceof Map) || trustedPublicKeys.size === 0
    || !databaseAdapter || typeof databaseAdapter.openDedicatedDatabase !== 'function'
    || typeof provision !== 'function') unavailable();

  let tenantDeployment;
  let boundDeployment;
  try {
    tenantDeployment = verifyTenantDeploymentManifestEnvelope({
      payload: envelope.payload,
      signature: envelope.signature,
      keyId: envelope.keyId,
      trustedPublicKeys,
    });
    const manifest = tenantDeployment.manifest;
    boundDeployment = assertVerifiedTenantDeploymentProvisioning({
      verified: tenantDeployment,
      agencyId: manifest.agencyId,
      publicOrigin: manifest.publicOrigin,
      runtimeId: manifest.runtimeId,
      releaseId: manifest.releaseId,
    });
  } catch {
    unavailable();
  }

  const expectedDatabaseResourceId = boundDeployment.manifest.resourceBindings.database;
  let target;
  try {
    target = await databaseAdapter.openDedicatedDatabase(Object.freeze({
      agencyId: boundDeployment.manifest.agencyId,
      databaseResourceId: expectedDatabaseResourceId,
    }));
    if (!target || target.databaseResourceId !== expectedDatabaseResourceId
      || !target.pool || typeof target.pool.connect !== 'function'
      || typeof target.close !== 'function') unavailable();

    return await provision({
      pool: target.pool,
      tenantDeployment: boundDeployment,
      targetDatabaseResourceId: target.databaseResourceId,
    });
  } catch {
    unavailable();
  } finally {
    try { await target?.close?.(); } catch { unavailable(); }
  }
}
