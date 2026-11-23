export function beginCustomerPolicyOperation({
  actor, role, agencyContext, clientId, documentId, draftId = null, requestContextVersion,
} = {}) {
  if (typeof actor !== 'string' || !actor
    || typeof role !== 'string' || !role
    || typeof agencyContext !== 'string' || !agencyContext
    || typeof clientId !== 'string' || !clientId
    || typeof documentId !== 'string' || !documentId
    || (draftId !== null && (typeof draftId !== 'string' || !draftId))
    || !Number.isSafeInteger(requestContextVersion) || requestContextVersion < 0) {
    throw new TypeError('A scoped Customer 360 policy operation context is required.');
  }
  return Object.freeze({ actor, role, agencyContext, clientId, documentId, draftId, requestContextVersion });
}

export function isCurrentCustomerPolicyOperation(operation, current) {
  if (!operation || !current) return false;
  return isCurrentCustomerPolicyOperationContext(operation, current)
    && current.tab === 'policies';
}

export function isCurrentCustomerPolicyOperationContext(operation, current) {
  if (!operation || !current) return false;
  return current.actor === operation.actor
    && current.role === operation.role
    && current.agencyContext === operation.agencyContext
    && current.clientId === operation.clientId
    && current.documentId === operation.documentId
    && current.draftId === operation.draftId
    && current.requestContextVersion === operation.requestContextVersion;
}
