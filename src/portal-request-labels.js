export function normalizePortalLanguage(language) {
  return String(language || '').toLowerCase().startsWith('es') ? 'es' : 'en';
}

const PORTAL_REQUEST_CATEGORIES = Object.freeze({
  general: Object.freeze({ es: 'Pregunta general', en: 'General question' }),
  appointment: Object.freeze({ es: 'Cita', en: 'Appointment' }),
  documents: Object.freeze({ es: 'Documentos', en: 'Documents' }),
  other: Object.freeze({ es: 'Otra solicitud', en: 'Other request' }),
});
const PORTAL_REQUEST_STATUSES = Object.freeze({
  new: Object.freeze({ es: 'Nueva', en: 'New' }),
  in_review: Object.freeze({ es: 'En revisión', en: 'In review' }),
  answered: Object.freeze({ es: 'Respondida', en: 'Answered' }),
  closed: Object.freeze({ es: 'Cerrada', en: 'Closed' }),
});

export function portalRequestCategoryLabel(category, language) {
  const labels = PORTAL_REQUEST_CATEGORIES[category];
  return labels?.[normalizePortalLanguage(language)] || String(category || '');
}

export function portalRequestStatusDisplayLabel(status, language) {
  const labels = PORTAL_REQUEST_STATUSES[status];
  return labels?.[normalizePortalLanguage(language)] || String(status || '');
}
