const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const SAFE_FAILURES = new Set([
  'PORTAL_DELIVERY_NOT_AUTHORIZED',
  'PORTAL_DELIVERY_DATABASE_UNAVAILABLE',
  'PORTAL_DELIVERY_IDENTITY_UNAVAILABLE',
]);

/** Read-only identity readiness check. It never leases work or contacts a provider. */
export async function checkPortalDeliveryWorkerReadiness({ runtime, agencyId, repository } = {}) {
  const checks = [];
  const runtimeReady = runtime === 'local-development';
  checks.push({ name: 'runtime', status: runtimeReady ? 'ready' : 'blocked', reason: runtimeReady ? null : 'runtime_not_local' });
  if (!runtimeReady) return { status: 'blocked', checks, identityBinding: 'not_checked' };

  const tenantReady = typeof agencyId === 'string' && UUID.test(agencyId);
  checks.push({ name: 'tenant_id_format', status: tenantReady ? 'ready' : 'blocked', reason: tenantReady ? null : 'synthetic_tenant_id_invalid' });
  if (!tenantReady) return { status: 'blocked', checks, identityBinding: 'not_checked' };
  if (!repository || typeof repository.verifyIdentity !== 'function') {
    checks.push({ name: 'tenant_identity', status: 'blocked', reason: 'identity_repository_unavailable' });
    return { status: 'blocked', checks, identityBinding: 'unavailable' };
  }

  let active = false;
  let failure = null;
  try { active = await repository.verifyIdentity({ agencyId }); }
  catch (error) { failure = SAFE_FAILURES.has(error?.code) ? error.code : 'PORTAL_DELIVERY_IDENTITY_UNAVAILABLE'; }
  const identityReady = active === true;
  const reason = identityReady ? null : failure || (active === false ? 'worker_identity_inactive' : 'PORTAL_DELIVERY_IDENTITY_UNAVAILABLE');
  checks.push({ name: 'tenant_identity', status: identityReady ? 'ready' : 'blocked', reason });
  return {
    status: checks.every((check) => check.status === 'ready') ? 'ready' : 'blocked',
    checks,
    identityBinding: identityReady ? 'verified' : failure ? 'unavailable' : 'inactive',
  };
}
