const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

export function linkedCommunicationClaimId(association) {
  const claimId = typeof association === 'string' ? association.trim() : '';
  return UUID_PATTERN.test(claimId) ? claimId : null;
}
