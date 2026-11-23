export function isCurrentPortalRequestSubmission({
  operationToken,
  currentToken,
  claimId,
  currentClaimId,
  authenticated,
  role,
}) {
  return Number.isSafeInteger(operationToken)
    && operationToken === currentToken
    && typeof claimId === 'string'
    && claimId.length > 0
    && claimId === currentClaimId
    && authenticated === true
    && role === 'Customer';
}
