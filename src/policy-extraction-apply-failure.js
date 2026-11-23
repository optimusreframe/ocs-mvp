export function policyExtractionApplyFailure(error) {
  const status = Number(error?.status);
  if ([404, 409, 412].includes(status)) {
    return {
      invalidateTargets: true,
      message: 'Faltan relaciones activas o permisos para aplicar todos los campos aprobados. Crea o vincula los registros requeridos y vuelve a cargar el borrador.',
    };
  }
  return {
    invalidateTargets: false,
    message: `No se aplicaron cambios: ${error?.message || 'error local'}`,
  };
}

export function policyExtractionAffectedPropertyId({ applied = {}, targets = {}, availableTargets = {} } = {}) {
  return applied.mortgage?.propertyId
    || applied.policy?.propertyId
    || applied.claim?.propertyId
    || applied.property?.id
    || targets.propertyId
    || availableTargets.mortgages?.find(item => item.id === targets.mortgageId)?.propertyId
    || availableTargets.policies?.find(item => item.id === targets.policyId)?.propertyId
    || availableTargets.claims?.find(item => item.id === targets.claimId)?.propertyId
    || '';
}
