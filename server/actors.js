// Fixed synthetic identities for local demos only. This is not authentication.
export const demoActors = Object.freeze({
  'admin-a': { id: '81111111-1111-4111-8111-111111111111', agencyId: '11111111-1111-4111-8111-111111111111', membershipId: '71111111-1111-4111-8111-111111111111', role: 'agency_admin' },
  'admin-reviewer-demo': { id: '81111111-1111-4111-8111-111111111114', agencyId: '11111111-1111-4111-8111-111111111111', membershipId: '71111111-1111-4111-8111-111111111114', role: 'agency_admin' },
  'adjuster-a': { id: '81111111-1111-4111-8111-aaaaaaaaaaaa', agencyId: '11111111-1111-4111-8111-111111111111', membershipId: '71111111-1111-4111-8111-aaaaaaaaaaaa', role: 'adjuster' },
  'assistant-a': { id: '81111111-1111-4111-8111-111111111112', agencyId: '11111111-1111-4111-8111-111111111111', membershipId: '71111111-1111-4111-8111-111111111112', role: 'assistant' },
  'accounting-a': { id: '81111111-1111-4111-8111-111111111113', agencyId: '11111111-1111-4111-8111-111111111111', membershipId: '71111111-1111-4111-8111-111111111113', role: 'accounting' },
  'adjuster-b': { id: '81111111-1111-4111-8111-222222222222', agencyId: '11111111-1111-4111-8111-222222222222', membershipId: '71111111-1111-4111-8111-222222222222', role: 'adjuster' },
});

const actorRoles = new Set(['agency_admin','adjuster','assistant','accounting']);
const uuidPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

// Authentication adapters must resolve verified identity and active agency membership
// before returning this minimum server-owned authorization context. Client-supplied
// role, tenant, membership, and capabilities are never copied into the request actor.
export function normalizeActorContext(actor) {
  if (!actor || typeof actor !== 'object' || Array.isArray(actor)) return null;
  const isUuid = (value) => typeof value === 'string' && uuidPattern.test(value);
  if (!isUuid(actor.id) || !isUuid(actor.agencyId) || !isUuid(actor.membershipId)) return null;
  if (!actorRoles.has(actor.role)) return null;
  return Object.freeze({ id: actor.id, agencyId: actor.agencyId, membershipId: actor.membershipId, role: actor.role });
}

// Portal identity must come from a verified authentication adapter and be
// mapped server-side to one active policyholder. Never build this from request
// parameters or the demo actor header.
export function normalizePortalIdentity(identity) {
  if (!identity || typeof identity !== 'object' || Array.isArray(identity)) return null;
  const isUuid = (value) => typeof value === 'string' && uuidPattern.test(value);
  if (!isUuid(identity.id) || !isUuid(identity.agencyId) || !isUuid(identity.policyholderId)) return null;
  return Object.freeze({ id: identity.id, agencyId: identity.agencyId, policyholderId: identity.policyholderId });
}

// Mitigation partners use a separate identity and relationship scope from
// policyholders. This context must be returned only by a trusted auth adapter.
export function normalizeMitigationIdentity(identity) {
  if (!identity || typeof identity !== 'object' || Array.isArray(identity)) return null;
  const isUuid = (value) => typeof value === 'string' && uuidPattern.test(value);
  if (!isUuid(identity.id) || !isUuid(identity.agencyId) || !isUuid(identity.partnerId)) return null;
  return Object.freeze({ id: identity.id, agencyId: identity.agencyId, partnerId: identity.partnerId });
}

export function demoActorFromRequest(request) {
  if (process.env.OCS_RUNTIME !== 'local-development') return null;
  const key = request.headers['x-ocs-demo-actor'];
  return typeof key === 'string' ? demoActors[key] ?? null : null;
}

// Loopback-only fixture identity for wiring the Customer Portal UI during local
// development. It is not an authentication mechanism and must never be used by
// a hosted runtime. server/index.js itself refuses every non-local runtime.
export function localDemoPortalIdentityFromRequest(request) {
  if (process.env.OCS_RUNTIME !== 'local-development' || request.headers['x-ocs-local-portal-demo'] !== 'policyholder-a') return null;
  return Object.freeze({
    id: '82111111-1111-4111-8111-111111111111',
    agencyId: '11111111-1111-4111-8111-111111111111',
    policyholderId: '22111111-1111-4111-8111-111111111111',
  });
}

// Loopback-only partner identity for local portal wiring tests. Not auth.
export function localDemoMitigationIdentityFromRequest(request) {
  if (process.env.OCS_RUNTIME !== 'local-development' || request.headers['x-ocs-local-mitigation-demo'] !== 'partner-a') return null;
  return Object.freeze({
    id: '83111111-1111-4111-8111-111111111111',
    agencyId: '11111111-1111-4111-8111-111111111111',
    partnerId: 'a3111111-1111-4111-8111-111111111111',
  });
}
