function validAgencyId(value) {
  return typeof value === 'string' && value.length > 0 && value.length <= 256 && !/[\u0000-\u001f\u007f]/.test(value);
}

export function capturePortalSessionReadScope({ requestToken, sessionGeneration, agencyId, role, authenticated } = {}) {
  if (!Number.isSafeInteger(requestToken) || requestToken < 1) return null;
  if (!Number.isSafeInteger(sessionGeneration) || sessionGeneration < 0) return null;
  if (!validAgencyId(agencyId) || role !== 'Customer' || authenticated !== true) return null;
  return Object.freeze({ requestToken, sessionGeneration, agencyId, role, authenticated });
}

export function portalSessionIdentityIsCurrent(expected, current) {
  return Boolean(expected && current && expected.authenticated === true && expected.role === 'Customer'
    && expected.sessionGeneration === current.sessionGeneration
    && expected.agencyId === current.agencyId
    && expected.role === current.role
    && current.authenticated === true);
}

export function portalSessionReadScopeIsCurrent(expected, current) {
  return portalSessionIdentityIsCurrent(expected, current) && expected.requestToken === current.requestToken;
}

export function portalClaimReadScopeIsCurrent(expectedSession, currentSession, expectedClaimId, currentClaimId) {
  return portalSessionReadScopeIsCurrent(expectedSession, currentSession)
    && typeof expectedClaimId === 'string' && expectedClaimId.length > 0
    && expectedClaimId === currentClaimId;
}
