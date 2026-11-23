export function claimsForClient(claims, clientId) {
  if (!Array.isArray(claims) || typeof clientId !== 'string' || !clientId) return [];
  return claims.filter((claim) => claim?.clientId === clientId);
}

export function synchronizeClientClaimSnapshots(claims, client) {
  if (!Array.isArray(claims) || !client?.id) return Array.isArray(claims) ? claims : [];
  return claims.map((claim) => claim?.clientId === client.id
    ? { ...claim, customer: client.name, email: client.email || '', updatedAt: client.updatedAt || claim.updatedAt }
    : claim);
}

export function unlinkDeletedClientClaims(claims, clientId, updatedAt) {
  if (!Array.isArray(claims) || typeof clientId !== 'string' || !clientId) return Array.isArray(claims) ? claims : [];
  return claims.map((claim) => claim?.clientId === clientId
    ? { ...claim, clientId: '', clientLinkStatus: 'Cliente eliminado · referencia ficticia conservada', updatedAt }
    : claim);
}
