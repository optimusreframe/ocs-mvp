import { readFile, writeFile } from 'node:fs/promises';
import { CONFIGURABLE_ROLE_CAPABILITIES, DEFAULT_ROLE_CAPABILITIES } from '../packages/ocs-domain/src/authorization.js';

const manifestPath = new URL('../server/test/route-capability-manifest.json', import.meta.url);
const outputPath = new URL('./authorization-matrix.json', import.meta.url);
const manifest = JSON.parse(await readFile(manifestPath, 'utf8'));
const conditionalByKey = new Map((manifest.conditionalRoutes ?? []).map((route) => [`${route.method} ${route.path}`, route]));
const roles = Object.keys(DEFAULT_ROLE_CAPABILITIES).sort();
const configurableRoles = [...manifest.configurableRoles].sort();

function canAccess(route, capabilities, role) {
  const key = `${route.method} ${route.path}`;
  const conditional = conditionalByKey.get(key);
  if (key === 'get /v1/clients/:clientId/policyholders') return capabilities.has('clients.read') && capabilities.has('claims.write');
  if (key === 'post /v1/support-tickets') return capabilities.has('support.tickets.write');
  if (key.startsWith('get /v1/portal-delivery/key-') || key.startsWith('post /v1/portal-delivery/key-registrations') || key.startsWith('get /v1/portal-delivery/provider-credentials') || key.startsWith('post /v1/portal-delivery/provider-credentials')) return role === 'agency_admin';
  if (key === 'get /v1/agency/custom-fields' || key === 'get /v1/agency/custom-fields/:fieldId') return capabilities.has('clients.read') || capabilities.has('claims.read');
  if (key === 'patch /v1/support-tickets/:ticketId') return capabilities.has('support.tickets.read') && capabilities.has('support.tickets.write');
  if (key === 'post /v1/claims') return capabilities.has('claims.write');
  return route.capabilities.every((capability) => capabilities.has(capability));
}

const normalizedRoutes = manifest.routes.map((route) => ({
  method: route.method,
  path: route.path,
  capabilities: [...route.capabilities].sort(),
}));
const conditionalActions = (manifest.conditionalRoutes ?? [])
  .filter(({ condition }) => condition.includes('additionally requires'))
  .map(({ method, path, condition }) => ({ method: method.toUpperCase(), path, condition }));

const defaultRoleMatrix = Object.fromEntries(roles.map((role) => {
  const capabilities = new Set(DEFAULT_ROLE_CAPABILITIES[role]);
  return [role, normalizedRoutes.filter((route) => canAccess(route, capabilities, role)).map(({ method, path }) => `${method.toUpperCase()} ${path}`)];
}));

const capabilityOverrideMatrix = CONFIGURABLE_ROLE_CAPABILITIES.map((capability) => ({
  capability,
  roles: Object.fromEntries(roles.map((role) => {
    const baseline = new Set(DEFAULT_ROLE_CAPABILITIES[role]);
    const without = new Set(baseline);
    without.delete(capability);
    const withCapability = new Set(baseline);
    withCapability.add(capability);
    const gainedRoutes = normalizedRoutes.filter((route) => !canAccess(route, baseline, role) && canAccess(route, withCapability, role)).map(({ method, path }) => `${method.toUpperCase()} ${path}`);
    const lostRoutes = normalizedRoutes.filter((route) => canAccess(route, baseline, role) && !canAccess(route, without, role)).map(({ method, path }) => `${method.toUpperCase()} ${path}`);
    const conditionalMatches = conditionalActions.filter((action) => action.condition.includes(capability));
    const explicitMatches = (manifest.actionGuards ?? []).filter((guard) => guard.capability === capability).map(({ method, path, condition }) => ({ method: method.toUpperCase(), path, condition }));
    const actionMatches = [...explicitMatches, ...conditionalMatches];
    const gainedActions = actionMatches.filter(() => !baseline.has(capability));
    const lostActions = actionMatches.filter(() => baseline.has(capability));
    return [role, { gainedRoutes, lostRoutes, gainedActions, lostActions }];
  })),
}));

const evidenceByCapability = new Map((manifest.capabilityEvidence ?? []).map((entry) => [entry.capability, entry.apiTests]));
const linkedApiEvidence = CONFIGURABLE_ROLE_CAPABILITIES.map((capability) => ({
  capability,
  apiTests: evidenceByCapability.get(capability) ?? [],
  hasLinkedApiTest: (evidenceByCapability.get(capability)?.length ?? 0) > 0,
}));
const dynamicEvidenceByCell = new Map((manifest.dynamicOverrideEvidence ?? []).map((entry) => [`${entry.role} ${entry.capability}`, entry]));
const dynamicOverrideCoverage = configurableRoles.flatMap((role) => CONFIGURABLE_ROLE_CAPABILITIES.map((capability) => {
  const key = `${role} ${capability}`;
  const evidence = dynamicEvidenceByCell.get(key);
  return {
    role,
    capability,
    expectedMode: DEFAULT_ROLE_CAPABILITIES[role].includes(capability) ? 'revoke' : 'grant',
    mode: evidence?.mode ?? null,
    apiTests: evidence?.apiTests ?? [],
    exercised: Boolean(evidence),
  };
}));

const output = {
  source: 'server/test/route-capability-manifest.json + packages/ocs-domain/src/authorization.js',
  scope: 'default roles × guarded agency routes; configurable agency roles × single capability grant/revoke evidence; conditional action guards; linked API behavior tests',
  routeCount: normalizedRoutes.length,
  roles: defaultRoleMatrix,
  configurableRoles,
  conditionalRoutes: manifest.conditionalRoutes ?? [],
  actionGuards: manifest.actionGuards ?? [],
  capabilityOverrides: capabilityOverrideMatrix,
  linkedApiEvidence,
  missingApiEvidence: linkedApiEvidence.filter(({ hasLinkedApiTest }) => !hasLinkedApiTest).map(({ capability }) => capability),
  dynamicOverrideCoverage,
  missingDynamicOverrides: dynamicOverrideCoverage.filter(({ exercised }) => !exercised).map(({ role, capability, expectedMode }) => ({ role, capability, expectedMode })),
};

await writeFile(outputPath, `${JSON.stringify(output, null, 2)}\n`);
console.log(JSON.stringify({
  output: outputPath.pathname,
  routeCount: output.routeCount,
  roleRouteCounts: Object.fromEntries(Object.entries(output.roles).map(([role, routes]) => [role, routes.length])),
  configurableCapabilities: CONFIGURABLE_ROLE_CAPABILITIES.length,
  capabilitiesWithLinkedApiTests: linkedApiEvidence.filter(({ hasLinkedApiTest }) => hasLinkedApiTest).length,
  missingApiEvidence: output.missingApiEvidence,
  dynamicOverrideCells: dynamicOverrideCoverage.length,
  dynamicallyExercisedCells: dynamicOverrideCoverage.filter(({ exercised }) => exercised).length,
  missingDynamicOverrides: output.missingDynamicOverrides.length,
}, null, 2));
