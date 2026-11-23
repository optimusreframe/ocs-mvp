import { tenantDeploymentOperationActions } from './tenant-deployment-operations.js';

const operatorIdPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const capabilityPattern = /^[A-Za-z][A-Za-z0-9._:-]{1,127}$/;
const actionNames = Object.freeze(Object.values(tenantDeploymentOperationActions));

function forbidden() {
  const error = new Error('Platform authorization is required for this control-plane operation.');
  error.code = 'CONTROL_PLANE_FORBIDDEN';
  throw error;
}

function exactActionCapabilities(value) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new TypeError('An explicit capability map is required for every tenant-deployment action.');
  const entries = Object.entries(value);
  if (entries.length !== actionNames.length
    || entries.some(([action, capability]) => !actionNames.includes(action) || typeof capability !== 'string' || !capabilityPattern.test(capability))) {
    throw new TypeError('The capability map must cover each tenant-deployment action exactly once.');
  }
  return Object.freeze(Object.fromEntries(entries));
}

function assuranceConfiguration(value) {
  if (!value || typeof value !== 'object' || Array.isArray(value)
    || Object.keys(value).sort().join(',') !== 'maxAuthAgeMs,requiredAcr,requiredAmr'
    || !Number.isSafeInteger(value.maxAuthAgeMs) || value.maxAuthAgeMs < 1 || value.maxAuthAgeMs > 86_400_000
    || typeof value.requiredAcr !== 'string' || !value.requiredAcr.trim() || value.requiredAcr.length > 256
    || !Array.isArray(value.requiredAmr) || value.requiredAmr.length === 0 || value.requiredAmr.length > 8
    || value.requiredAmr.some((item) => typeof item !== 'string' || !item.trim() || item.length > 64)
    || new Set(value.requiredAmr).size !== value.requiredAmr.length) {
    throw new TypeError('Explicit recent-authentication requirements are required for control-plane actions.');
  }
  return Object.freeze({
    maxAuthAgeMs: value.maxAuthAgeMs,
    requiredAcr: value.requiredAcr,
    requiredAmr: Object.freeze([...value.requiredAmr]),
  });
}

function verifiedSubject(context) {
  if (!context || typeof context !== 'object' || Array.isArray(context) || Object.getPrototypeOf(context) !== Object.prototype) forbidden();
  const contextKeys = Reflect.ownKeys(context);
  const descriptors = Object.getOwnPropertyDescriptors(context);
  if (contextKeys.length !== 3 || contextKeys.some((key) => typeof key !== 'string')
    || contextKeys.sort().join(',') !== 'identityVerified,issuer,subject'
    || Object.keys(descriptors).length !== 3
    || Object.values(descriptors).some((descriptor) => !descriptor.enumerable || !Object.hasOwn(descriptor, 'value'))
    || context.identityVerified !== true
    || typeof context.issuer !== 'string' || !context.issuer.trim() || context.issuer.length > 2048
    || typeof context.subject !== 'string' || !context.subject.trim() || context.subject.length > 512) forbidden();
  let issuer;
  try { issuer = new URL(context.issuer); } catch { forbidden(); }
  if (issuer.protocol !== 'https:' || issuer.username || issuer.password || issuer.search || issuer.hash) forbidden();
  return Object.freeze({ issuer: context.issuer, subject: context.subject });
}

function authorizedState(state, capability, authPolicy, nowMs) {
  const { session, operator } = state ?? {};
  if (!session || session.status !== 'active'
    || typeof session.authenticatedAt !== 'string' || !Number.isFinite(Date.parse(session.authenticatedAt))
    || new Date(session.authenticatedAt).toISOString() !== session.authenticatedAt
    || Date.parse(session.authenticatedAt) > nowMs
    || nowMs - Date.parse(session.authenticatedAt) > authPolicy.maxAuthAgeMs
    || session.acr !== authPolicy.requiredAcr || !Array.isArray(session.amr)
    || !authPolicy.requiredAmr.every((item) => session.amr.includes(item))) forbidden();
  if (!operator || operator.status !== 'active' || !operatorIdPattern.test(operator.operatorId ?? '')
    || !Number.isSafeInteger(operator.version) || operator.version < 1
    || !Array.isArray(operator.capabilities) || new Set(operator.capabilities).size !== operator.capabilities.length
    || operator.capabilities.some((item) => typeof item !== 'string' || !capabilityPattern.test(item))
    || !operator.capabilities.includes(capability)) forbidden();
  return Object.freeze({ status: 'active', actorId: operator.operatorId, operatorVersion: operator.version });
}

/**
 * Creates an identity-provider-neutral authorizer. `withCurrentAuthorizationState`
 * must read and lock the live session/binding and operator rows in one control-plane
 * transaction, then hold those locks while awaiting `execute`. That gives revocation
 * a serial order relative to the protected operation. The host supplies verified
 * issuer/subject only; assurance facts come from the locked current session record.
 * No capability map or MFA policy has a default.
 */
export function createPlatformOperatorAuthorizer({
  withCurrentAuthorizationState,
  actionCapabilities,
  assurance,
  now = Date.now,
} = {}) {
  if (typeof withCurrentAuthorizationState !== 'function' || typeof now !== 'function') {
    throw new TypeError('Control-plane authorization requires a transaction-scoped current-state resolver.');
  }
  const requiredCapabilities = exactActionCapabilities(actionCapabilities);
  const authPolicy = assuranceConfiguration(assurance);

  return async function authorizeTenantDeploymentAction({ action, context, execute } = {}) {
    if (!actionNames.includes(action) || typeof execute !== 'function') forbidden();
    const subject = verifiedSubject(context);
    const capability = requiredCapabilities[action];
    const nowMs = now();
    if (!Number.isSafeInteger(nowMs)) forbidden();
    return withCurrentAuthorizationState({ ...subject, capability }, async (state) => {
      const decision = authorizedState(state, capability, authPolicy, nowMs);
      return execute(decision);
    });
  };
}

export const tenantDeploymentAuthorizationActions = actionNames;
