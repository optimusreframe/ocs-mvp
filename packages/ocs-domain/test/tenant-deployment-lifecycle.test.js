import assert from 'node:assert/strict';
import test from 'node:test';
import {
  canTransitionTenantDeployment,
  isTenantDeploymentStatus,
  tenantDeploymentNextStatuses,
  TENANT_DEPLOYMENT_STATUSES,
} from '../src/tenant-deployment-lifecycle.js';

test('tenant deployment lifecycle exposes the exact finite status set', () => {
  assert.deepEqual(TENANT_DEPLOYMENT_STATUSES, [
    'draft', 'provisioning', 'provisioned', 'failed', 'active', 'draining', 'suspended', 'decommissioned',
  ]);
  for (const status of TENANT_DEPLOYMENT_STATUSES) assert.equal(isTenantDeploymentStatus(status), true);
  for (const invalid of ['', 'deleted', 'unknown', null, 1]) assert.equal(isTenantDeploymentStatus(invalid), false);
});

test('tenant deployment lifecycle allows only the reviewed onboarding, replacement, suspension, and retirement transitions', () => {
  const allowed = new Set([
    'draft>provisioning', 'draft>decommissioned',
    'provisioning>provisioned', 'provisioning>failed', 'provisioning>decommissioned',
    'provisioned>active', 'provisioned>decommissioned',
    'failed>provisioning', 'failed>decommissioned',
    'active>draining', 'active>suspended',
    'draining>active', 'draining>decommissioned',
    'suspended>active', 'suspended>draining', 'suspended>decommissioned',
  ]);
  for (const from of TENANT_DEPLOYMENT_STATUSES) {
    assert.deepEqual(tenantDeploymentNextStatuses(from), TENANT_DEPLOYMENT_STATUSES.filter(to => allowed.has(`${from}>${to}`)));
    for (const to of TENANT_DEPLOYMENT_STATUSES) assert.equal(canTransitionTenantDeployment(from, to), allowed.has(`${from}>${to}`), `${from} -> ${to}`);
  }
  assert.deepEqual(tenantDeploymentNextStatuses('invalid'), []);
  assert.equal(canTransitionTenantDeployment('decommissioned', 'active'), false);
});
