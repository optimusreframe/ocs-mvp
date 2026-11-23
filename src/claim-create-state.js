export function activePoliciesForClaimProperty(policies, propertyId) {
  if (typeof propertyId !== 'string' || !propertyId) return [];
  return (Array.isArray(policies) ? policies : []).filter((policy) =>
    policy?.status === 'active' && policy.propertyId === propertyId,
  );
}

export function selectedClaimPolicyForProperty(policies, propertyId, selectedPolicyId) {
  return activePoliciesForClaimProperty(policies, propertyId)
    .some((policy) => policy.id === selectedPolicyId) ? selectedPolicyId : '';
}

export function selectedClaimPropertyRegion(properties, propertyId, fallback = 'FL') {
  const property = (Array.isArray(properties) ? properties : []).find((item) =>
    item?.id === propertyId && item.status === 'active',
  );
  const region = String(property?.region ?? '').trim().toUpperCase();
  return /^[A-Z]{2}$/.test(region) ? region : fallback;
}
