export function createStaffMortgageContext({ claimId, clientId, agencyId, claimGeneration, mortgageVisibility, propertyIds, auth, capabilitiesVerified, clientGeneration, recordsGeneration }, propertyId) {
  const selected = auth?.selectedAgency;
  if (!auth || !capabilitiesVerified || !selected?.membershipId || !selected?.role || selected.agencyId !== agencyId
    || !Number.isSafeInteger(clientGeneration) || !Number.isSafeInteger(recordsGeneration)) return null;
  if (!claimId || !clientId || !agencyId || !propertyId || !Number.isSafeInteger(claimGeneration)
    || mortgageVisibility !== 'visible' || !Array.isArray(propertyIds) || !propertyIds.includes(propertyId)) return null;
  return Object.freeze({ claimId, clientId, agencyId, claimGeneration, propertyId, auth, mode: auth.mode, membershipId: selected.membershipId, role: selected.role, clientGeneration, recordsGeneration });
}

export function staffMortgageContextIsCurrent(context, current) {
  if (!context) return false;
  const latest = createStaffMortgageContext(current, context.propertyId);
  return Boolean(latest && latest.claimId === context.claimId && latest.clientId === context.clientId
    && latest.agencyId === context.agencyId && latest.claimGeneration === context.claimGeneration && latest.auth === context.auth
    && latest.mode === context.mode && latest.membershipId === context.membershipId && latest.role === context.role
    && latest.clientGeneration === context.clientGeneration && latest.recordsGeneration === context.recordsGeneration);
}

export function clearStaffMortgageProjections(records, propertyIds = [], reason = 'No se pudo verificar el permiso hipotecario; los datos se ocultaron.') {
  const ids = new Set([
    ...Object.keys(records && typeof records === 'object' ? records : {}),
    ...(Array.isArray(propertyIds) ? propertyIds.filter(id => typeof id === 'string' && id.length > 0) : []),
  ]);
  return Object.fromEntries([...ids].map(id => [id, {
    ...(records?.[id] ?? {}),
    loading: false,
    saving: false,
    attempt: null,
    mutationToken: null,
    confirmed: null,
    readBlocked: true,
    items: [],
    nextCursor: null,
    form: null,
    formError: '',
    message: '',
    error: reason,
  }]));
}

export function hasPendingStaffMortgageMutation(records) {
  return Object.values(records || {}).some(record => Boolean(record?.saving || record?.attempt));
}
