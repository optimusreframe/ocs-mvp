export function claimDisplayReference(claim) {
  const claimNumber = typeof claim?.claimNumber === 'string' ? claim.claimNumber.trim() : '';
  if (claimNumber) return claimNumber.slice(0, 48);
  const uuidPrefix = typeof claim?.id === 'string' ? /^[0-9a-f]{8}/i.exec(claim.id)?.[0] : '';
  return uuidPrefix ? `OCS-${uuidPrefix.toUpperCase()}` : 'Claim sin referencia';
}
