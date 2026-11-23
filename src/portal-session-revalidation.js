const MINIMUM_REFRESH_INTERVAL_MS = 30_000;
const VISIBILITY_FIELDS = Object.freeze(['progress', 'documents', 'requests', 'appointments', 'support']);

export function portalVisibilityFromResponse(body) {
  const policy = body?.visibility ?? body;
  if (!policy || typeof policy !== 'object' || Array.isArray(policy)) return null;
  if (VISIBILITY_FIELDS.some((field) => typeof policy[field] !== 'boolean')) return null;
  if (!Number.isInteger(policy.version) || policy.externalServices !== false) return null;
  return policy;
}

export function shouldRevalidatePortalSession({
  authenticated,
  role,
  portalActive,
  documentVisible,
  busy,
  lastCheckedAt = 0,
  now = Date.now(),
}) {
  if (!authenticated || role !== 'Customer' || !portalActive || !documentVisible || busy) return false;
  if (!Number.isFinite(lastCheckedAt) || lastCheckedAt <= 0) return true;
  return Number.isFinite(now) && now - lastCheckedAt >= MINIMUM_REFRESH_INTERVAL_MS;
}

export function portalVisibilityPolicyChanged(currentPolicy, nextPolicy) {
  if (!currentPolicy || typeof currentPolicy !== 'object' || !nextPolicy || typeof nextPolicy !== 'object') return true;
  return VISIBILITY_FIELDS.some((field) => (currentPolicy[field] !== false) !== (nextPolicy[field] !== false));
}
