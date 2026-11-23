export function calendarCivilDate(value) {
  if (typeof value !== 'string' || !/^(?!0000)\d{4}-\d{2}-\d{2}$/.test(value)) throw new TypeError('Elige una fecha válida.');
  const date = new Date(`${value}T00:00:00Z`);
  if (!Number.isFinite(date.getTime()) || date.toISOString().slice(0, 10) !== value) throw new TypeError('Elige una fecha válida.');
  return date;
}
export function validateCalendarDateRange(from, to) {
  calendarCivilDate(from); calendarCivilDate(to);
  if (from >= to) throw new TypeError('El fin del rango debe ser posterior al inicio.');
  return Object.freeze({ from, to });
}
export function calendarRangeForDate({ date, view = 'month', offset = 0 }) {
  const first = calendarCivilDate(date);
  if (!['month', 'week', 'day'].includes(view) || !Number.isSafeInteger(offset)) throw new TypeError('Vista de calendario inválida.');
  if (view === 'month') { first.setUTCDate(1); first.setUTCMonth(first.getUTCMonth() + offset); }
  else first.setUTCDate(first.getUTCDate() + (view === 'week' ? -first.getUTCDay() + offset * 7 : offset));
  const end = new Date(first);
  if (view === 'month') end.setUTCMonth(end.getUTCMonth() + 1);
  else end.setUTCDate(end.getUTCDate() + (view === 'week' ? 7 : 1));
  if (!Number.isFinite(first.getTime()) || !Number.isFinite(end.getTime())) throw new TypeError('Elige una fecha válida.');
  return validateCalendarDateRange(first.toISOString().slice(0, 10), end.toISOString().slice(0, 10));
}
