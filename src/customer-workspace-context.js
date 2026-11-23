export function customerWorkspaceContextKey({ actor, role, agencyId, capabilities = [], accessPolicy = null } = {}) {
  if (!Array.isArray(capabilities) || capabilities.some((item) => typeof item !== 'string')) {
    throw new TypeError('Customer workspace capabilities must be a string array.');
  }
  return JSON.stringify([
    typeof actor === 'string' ? actor : '',
    typeof role === 'string' ? role : '',
    typeof agencyId === 'string' ? agencyId : '',
    [...new Set(capabilities)].sort(),
    accessPolicy && typeof accessPolicy === 'object'
      ? {
          clientContactVisibility: accessPolicy.clientContactVisibility || '',
          mortgageVisibility: accessPolicy.mortgageVisibility || '',
          documentAccess: accessPolicy.documentAccess || '',
          noteAccess: accessPolicy.noteAccess || '',
        }
      : null,
  ]);
}
