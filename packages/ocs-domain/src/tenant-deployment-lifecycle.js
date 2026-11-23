export const TENANT_DEPLOYMENT_STATUSES = Object.freeze([
  'draft', 'provisioning', 'provisioned', 'failed', 'active', 'draining', 'suspended', 'decommissioned',
]);

const transitions = Object.freeze({
  draft: Object.freeze(['provisioning', 'decommissioned']),
  provisioning: Object.freeze(['provisioned', 'failed', 'decommissioned']),
  provisioned: Object.freeze(['active', 'decommissioned']),
  failed: Object.freeze(['provisioning', 'decommissioned']),
  active: Object.freeze(['draining', 'suspended']),
  draining: Object.freeze(['active', 'decommissioned']),
  suspended: Object.freeze(['active', 'draining', 'decommissioned']),
  decommissioned: Object.freeze([]),
});

export function isTenantDeploymentStatus(value) {
  return TENANT_DEPLOYMENT_STATUSES.includes(value);
}

export function canTransitionTenantDeployment(fromStatus, toStatus) {
  return transitions[fromStatus]?.includes(toStatus) ?? false;
}

export function tenantDeploymentNextStatuses(fromStatus) {
  return transitions[fromStatus] || Object.freeze([]);
}
