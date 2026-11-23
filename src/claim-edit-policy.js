import { customerRecordsBelongToClient } from './customer-record-scope.js';

export function claimEditPolicyOptions(claim, policies) {
  const active = (Array.isArray(policies) ? policies : [])
    .filter((policy) => policy?.status === 'active' && policy.propertyId === claim?.propertyId)
    .map((policy) => ({ ...policy, current: false }));

  if (claim?.policyId && !active.some((policy) => policy.id === claim.policyId)) {
    active.unshift({
      id: claim.policyId,
      propertyId: claim.propertyId,
      carrierName: 'Póliza vinculada actual',
      effectiveDate: '',
      status: 'current',
      current: true,
    });
  }
  return active;
}

export function validateClaimEditChoices(clientId, { policies, activePolicyholders, archivedPolicyholders }) {
  if (!customerRecordsBelongToClient(policies, clientId)
      || policies.some((policy) => typeof policy.id !== 'string' || !policy.id || policy.status !== 'active')
      || new Set(policies.map((policy) => policy.id)).size !== policies.length) {
    throw new Error('La API devolvió pólizas activas que no coinciden con el cliente; no se abrió el editor del claim.');
  }
  if (!customerRecordsBelongToClient(activePolicyholders, clientId)
      || activePolicyholders.some((item) => item.status !== 'active')
      || !customerRecordsBelongToClient(archivedPolicyholders, clientId)
      || archivedPolicyholders.some((item) => item.status !== 'archived')) {
    throw new Error('La API devolvió policyholders fuera del estado o cliente solicitado; no se abrió el editor del claim.');
  }
  const policyholders = [...activePolicyholders, ...archivedPolicyholders];
  if (policyholders.some((item) => typeof item.id !== 'string' || !item.id)
      || new Set(policyholders.map((item) => item.id)).size !== policyholders.length) {
    throw new Error('La API devolvió policyholders repetidos o inválidos; no se abrió el editor del claim.');
  }
  return { policies, policyholders };
}

export function claimEditPayload(values, currentPolicyId = null) {
  const payload = {
    lossType: String(values.lossType),
    lossDate: String(values.lossDate),
    region: String(values.region).trim().toUpperCase(),
  };
  const nextPolicyId = String(values.policyId || '') || null;
  if (nextPolicyId !== (currentPolicyId || null)) payload.policyId = nextPolicyId;
  if (Array.isArray(values.policyholderIds)) {
    const nextIds = [...new Set(values.policyholderIds.map(String).filter(Boolean))].sort();
    const currentIds = [...new Set((values.currentPolicyholderIds || []).map(String).filter(Boolean))].sort();
    if (nextIds.length && (nextIds.length !== currentIds.length || nextIds.some((id, index) => id !== currentIds[index]))) {
      payload.policyholderIds = nextIds;
    }
  }
  return payload;
}

export function claimEditPolicyholderOptions(claim, policyholders) {
  const linked = new Set(Array.isArray(claim?.policyholderIds) ? claim.policyholderIds : []);
  const options = (Array.isArray(policyholders) ? policyholders : [])
    .filter((item) => item?.status === 'active' || linked.has(item?.id))
    .map((item) => ({ ...item, current: linked.has(item.id) }));
  const known = new Set(options.map((item) => item.id));
  for (const id of linked) {
    if (!known.has(id)) options.push({ id, displayName: 'Policyholder vinculado actual', status: 'current', current: true });
  }
  return options;
}
