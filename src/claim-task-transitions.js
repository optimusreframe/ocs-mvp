const TASK_TRANSITIONS = Object.freeze({
  open: Object.freeze(['in_progress', 'blocked', 'cancelled', 'done']),
  in_progress: Object.freeze(['blocked', 'cancelled', 'done']),
  blocked: Object.freeze(['open', 'in_progress', 'cancelled', 'done']),
  done: Object.freeze([]),
  cancelled: Object.freeze([]),
});

export function claimTaskStatusOptions(current) {
  if (!Object.hasOwn(TASK_TRANSITIONS, current)) return [];
  return [current, ...TASK_TRANSITIONS[current]];
}
