export function claimDetailResponseBelongsToClaim(tab, body, claimId, propertyId = null) {
  if (!claimId || !body || typeof body !== 'object') return false;
  if (tab === 'mortgages') {
    return Boolean(propertyId && Array.isArray(body.items) && body.items.every((item) => item && item.propertyId === propertyId));
  }
  if (['tasks', 'documents', 'notes', 'email', 'phone'].includes(tab)) {
    return Array.isArray(body.items) && body.items.every((item) => item && item.claimId === claimId);
  }
  if (tab === 'activity') return body.claimId === claimId && Array.isArray(body.items);
  if (tab === 'workflow') return body.id === claimId;
  if (tab === 'customFields') return body.entityType === 'claim' && body.entityId === claimId;
  return false;
}

export function claimPropertyPolicyBelongsToClaim(body, claim) {
  if (!claim?.id || !claim?.clientId || !claim?.propertyId || !body?.property || typeof body.property !== 'object') return false;
  const property = body.property;
  if (property.id !== claim.propertyId || property.clientId !== claim.clientId) return false;
  if (claim.policyId == null) return body.policy === null;
  const policy = body.policy;
  return Boolean(policy && typeof policy === 'object'
    && policy.id === claim.policyId
    && policy.clientId === claim.clientId
    && policy.propertyId === claim.propertyId);
}

export function claimPublicationRecipientsBelongToClaim(body, claim) {
  if (!claim?.id || !claim?.clientId || !Array.isArray(claim.policyholderIds)
    || !body || typeof body !== 'object' || !Array.isArray(body.items) || body.items.length > 10) return false;
  const linked = new Set(claim.policyholderIds);
  const seen = new Set();
  return body.items.every((item) => {
    if (!item || typeof item.id !== 'string' || !linked.has(item.id) || seen.has(item.id)
      || item.clientId !== claim.clientId || !['active', 'archived'].includes(item.status)) return false;
    seen.add(item.id);
    return true;
  });
}

export function beginClaimDetailTabRequest(detail, tab) {
  detail.requestVersions ||= {};
  const requestId = (detail.requestVersions[tab] || 0) + 1;
  detail.requestVersions[tab] = requestId;
  return requestId;
}

export function isCurrentClaimDetailTabRequest(detail, tab, requestId) {
  return Boolean(detail && Number.isSafeInteger(requestId) && detail.requestVersions?.[tab] === requestId);
}

export function beginCustomerClaimDetailOperation({
  actor, role, agencyContext, clientId, claimId, tab, requestContextVersion,
} = {}) {
  const required = { actor, role, agencyContext, clientId, claimId, tab };
  const missing = Object.entries(required)
    .filter(([, value]) => typeof value !== 'string' || !value)
    .map(([key]) => key);
  if (!Number.isSafeInteger(requestContextVersion) || requestContextVersion < 0) missing.push('requestContextVersion');
  if (missing.length) throw new TypeError(`A scoped Customer 360 claim detail operation context is required (missing: ${missing.join(', ')}).`);
  return Object.freeze({ actor, role, agencyContext, clientId, claimId, tab, requestContextVersion });
}

export function isCurrentCustomerClaimDetailOperation(operation, current) {
  if (!operation || !current) return false;
  return isSameCustomerClaimDetailOperationContext(operation, current)
    && current.tab === operation.tab
    && current.canRead === true;
}

export function isSameCustomerClaimDetailOperationContext(operation, current) {
  if (!operation || !current) return false;
  return current.actor === operation.actor
    && current.role === operation.role
    && current.agencyContext === operation.agencyContext
    && current.clientId === operation.clientId
    && current.claimId === operation.claimId
    && current.requestContextVersion === operation.requestContextVersion;
}

export function reconcileCommittedScopedMutation({ isCurrent, invalidate, apply } = {}) {
  invalidate?.();
  if (isCurrent?.() !== true) return false;
  apply?.();
  return true;
}

export function claimMutationReadModelScopeMatches({ agencyId, clientId, currentAgencyId, currentClientId } = {}) {
  return Boolean(agencyId && clientId && agencyId === currentAgencyId && clientId === currentClientId);
}

export async function runScopedCustomerClaimMutation({ operation, getCurrent, mutate, apply, onError, onStale, onFinally } = {}) {
  const current = () => getCurrent?.();
  const isCurrent = () => isCurrentCustomerClaimDetailOperation(operation, current());
  const isSameScope = () => isSameCustomerClaimDetailOperationContext(operation, current());
  try {
    const result = await mutate();
    if (!isCurrent()) {
      onStale?.();
      return { status: 'stale' };
    }
    await apply?.(result);
    return isCurrent() ? { status: 'applied', result } : { status: 'stale' };
  } catch (error) {
    if (!isCurrent()) {
      onStale?.();
      return { status: 'stale' };
    }
    await onError?.(error);
    return { status: 'failed', error };
  } finally {
    if (isSameScope()) onFinally?.();
  }
}
