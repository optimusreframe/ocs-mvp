export function readAccessDenied(error) {
  return [401, 403, 404].includes(Number(error?.status));
}

// Call only after a fresh, validated snapshot and current-owner checks.
// A scoped endpoint403 is not evidence of a global documents.read loss.
export function assertStaffDocumentReadCapability(snapshot) {
  if (!Array.isArray(snapshot?.capabilities)) throw new TypeError('A verified capability snapshot is required.');
  if (!snapshot.capabilities.includes('documents.read')) throw Object.assign(new Error('Current document read access could not be verified.'), {status:403,documentsReadDenied:true});
}

// Claim-owned surfaces must retire their parent before handling narrower losses.
// Missing Claim access is not inferred from an arbitrary endpoint403.
export function assertStaffClaimReadCapability(snapshot) {
  if (!Array.isArray(snapshot?.capabilities)) throw new TypeError('A verified capability snapshot is required.');
  if (!snapshot.capabilities.includes('claims.read')) throw Object.assign(new Error('Current Claim read access could not be verified.'), {status:403,claimReadDenied:true});
}
