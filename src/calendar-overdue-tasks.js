const overdueStatuses = new Set(['open', 'in_progress', 'blocked']);

export function isCalendarTaskOverdue(task, now = new Date()) {
  if (!task || typeof task !== 'object' || !overdueStatuses.has(task.status)) return false;
  const dueAt = Date.parse(task.dueAt);
  const nowMs = new Date(now).getTime();
  return Number.isFinite(dueAt) && Number.isFinite(nowMs) && dueAt < nowMs;
}

export function filterOverdueCalendarTasks(tasks, now = new Date()) {
  if (!Array.isArray(tasks)) throw new TypeError('Calendar tasks must be an array');
  return tasks.filter((task) => isCalendarTaskOverdue(task, now));
}
