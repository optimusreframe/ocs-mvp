/** Format an instant as a datetime-local value in the user's local timezone. */
export function toDateTimeLocalValue(value, offsetMinutes = undefined) {
  if (typeof value !== 'string' || !value.trim()) return '';
  const instant = new Date(value);
  if (!Number.isFinite(instant.getTime())) return '';
  const offset = offsetMinutes === undefined ? instant.getTimezoneOffset() : offsetMinutes;
  if (!Number.isInteger(offset) || Math.abs(offset) > 24 * 60) return '';
  return new Date(instant.getTime() - offset * 60_000).toISOString().slice(0, 16);
}

/** Do not rewrite a more precise stored deadline when a Task edit leaves its display unchanged. */
export function taskDueDateFields({ value = '', originalValue = '', editing = false } = {}) {
  if (editing && value === originalValue) return {};
  if (!value) return { dueAt: null };
  const instant = new Date(value);
  if (!Number.isFinite(instant.getTime())) throw new TypeError('The Task due date is invalid.');
  return { dueAt: instant.toISOString() };
}
