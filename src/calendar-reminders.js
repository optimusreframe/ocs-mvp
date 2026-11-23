export function calendarReminderLabel(event, at = Date.now()) {
  if (event?.eventType !== 'reminder') return '';
  if (event.status === 'completed') return 'Completado';
  if (event.status === 'cancelled') return 'Cancelado';
  const startsAt = Date.parse(event.startsAt);
  if (event.status !== 'scheduled' || !Number.isFinite(startsAt) || !Number.isFinite(at)) return 'Fecha sin verificar';
  return startsAt <= at ? 'Pendiente' : 'Próximo';
}
