export function customerNoteLinkedClaimId(note, canReadClaims) {
  if (typeof canReadClaims !== 'function' || !canReadClaims() || !note || typeof note !== 'object') return null;
  const claimId = note.claimId;
  return typeof claimId === 'string' && /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/iu.test(claimId)
    ? claimId
    : null;
}
