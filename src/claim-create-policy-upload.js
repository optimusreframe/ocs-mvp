export function claimCreatePolicyUploadAllowed({ clientId, documentsWrite, mortgageVisible }) {
  return typeof clientId === 'string' && clientId.length > 0 && documentsWrite === true && mortgageVisible === true;
}

export function claimCreatePolicyUploadIsCurrent({
  generation,
  currentGeneration,
  clientId,
  currentClientId,
  agencyId,
  currentAgencyId,
  viewOpen,
}) {
  return Number.isSafeInteger(generation)
    && generation === currentGeneration
    && typeof clientId === 'string'
    && clientId.length > 0
    && clientId === currentClientId
    && typeof agencyId === 'string'
    && agencyId.length > 0
    && agencyId === currentAgencyId
    && viewOpen === true;
}

export function policyApplyCreatedClaimNavigation({ applied, createClaim } = {}) {
  const claimId = applied?.claim?.id;
  if (createClaim !== true || typeof claimId !== 'string' || !claimId.trim()) return null;
  return Object.freeze({ tab: 'claims', claimId });
}
