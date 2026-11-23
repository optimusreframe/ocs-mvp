export const SUPPORT_ACCESS_CAPABILITIES = Object.freeze([
  Object.freeze({ id: 'claim.read', label: 'Leer el claim' }),
  Object.freeze({ id: 'claim.activity.read', label: 'Leer actividad' }),
  Object.freeze({ id: 'claim.documents.read', label: 'Leer documentos del claim' }),
]);
export const SUPPORT_ACCESS_LEGACY_CAPABILITY_LABELS = Object.freeze({
  'claim.update': 'Actualizar el claim · permiso legado sin sink JIT',
});

export function buildSupportGrantReviewPayload(grant, { decision, approvedCapabilities = [], reason } = {}) {
  if (!grant || typeof grant !== 'object' || grant.status !== 'requested') throw new Error('La solicitud ya no está pendiente. Actualiza la lista.');
  if (!['approved', 'denied'].includes(decision)) throw new Error('Selecciona aprobar o denegar.');
  const normalizedReason = typeof reason === 'string' ? reason.trim() : '';
  if (normalizedReason.length < 10 || normalizedReason.length > 500 || /[\u0000-\u001f\u007f]/.test(normalizedReason)) {
    throw new Error('La razón debe tener entre 10 y 500 caracteres visibles.');
  }
  if (decision === 'denied') return Object.freeze({ decision, reason: normalizedReason });

  if (!Array.isArray(approvedCapabilities) || !approvedCapabilities.length) throw new Error('Aprueba al menos un permiso solicitado.');
  const requested = Array.isArray(grant.requestedCapabilities) ? grant.requestedCapabilities : [];
  const unique = [...new Set(approvedCapabilities)];
  if (unique.length !== approvedCapabilities.length
      || unique.some((capability) => !SUPPORT_ACCESS_CAPABILITIES.some((item) => item.id === capability) || !requested.includes(capability))) {
    throw new Error('Solo puedes aprobar permisos únicos incluidos en la solicitud.');
  }
  if (unique.some((capability) => ['claim.activity.read', 'claim.documents.read'].includes(capability)) && !unique.includes('claim.read')) {
    throw new Error('Los permisos de actividad y documentos requieren también lectura del claim.');
  }
  return Object.freeze({ decision, approvedCapabilities: Object.freeze(unique), reason: normalizedReason });
}

export function buildSupportGrantRevocationPayload(grant, reason) {
  if (!grant || !['approved', 'active'].includes(grant.status)) throw new Error('Solo se puede revocar una solicitud aprobada o activa.');
  const normalizedReason = typeof reason === 'string' ? reason.trim() : '';
  if (normalizedReason.length < 10 || normalizedReason.length > 500 || /[\u0000-\u001f\u007f]/.test(normalizedReason)) {
    throw new Error('La razón debe tener entre 10 y 500 caracteres visibles.');
  }
  return Object.freeze({ reason: normalizedReason });
}
