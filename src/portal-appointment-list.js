export function portalAppointmentStatusLabel(status, language = 'es') {
  const labels = {
    scheduled: { es: 'Programada', en: 'Scheduled' },
    completed: { es: 'Completada', en: 'Completed' },
    cancelled: { es: 'Cancelada', en: 'Cancelled' },
  };
  return labels[status]?.[language === 'en' ? 'en' : 'es'] || (language === 'en' ? 'Status unavailable' : 'Estado no disponible');
}

export function formatPortalAppointmentRange(appointment, language = 'es') {
  const start = Date.parse(appointment?.startsAt);
  const end = Date.parse(appointment?.endsAt);
  if (!Number.isFinite(start) || !Number.isFinite(end) || end <= start) return language === 'en' ? 'Time unavailable' : 'Horario no disponible';
  const locale = language === 'en' ? 'en-US' : 'es-US';
  const formatter = new Intl.DateTimeFormat(locale, {
    year: 'numeric',
    month: 'short',
    day: 'numeric',
    hour: 'numeric',
    minute: '2-digit',
    timeZoneName: 'longOffset',
  });
  return `${formatter.format(start)} – ${formatter.format(end)}`;
}
