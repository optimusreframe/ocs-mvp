import { claimTaskStatusOptions } from './claim-task-transitions.js';

const DEMO_TASK_STATUSES = new Set(['open', 'in_progress', 'blocked', 'done', 'cancelled']);

export function demoTaskStatusOptions(current) {
  return claimTaskStatusOptions(current);
}

export function moveDemoTaskStatus(items, { taskId, status, updatedAt = Date.now() } = {}) {
  if (!Array.isArray(items)) throw new TypeError('Demo tasks must be an array');
  if (typeof taskId !== 'string' || !taskId.trim()) throw new TypeError('A demo task ID is required');
  if (!DEMO_TASK_STATUSES.has(status)) throw new TypeError('Unsupported demo task status');
  if (!Number.isFinite(updatedAt) || updatedAt < 0) throw new TypeError('A valid update timestamp is required');

  let found = false;
  const next = items.map((item) => {
    if (item?.id !== taskId) return item;
    found = true;
    if (!demoTaskStatusOptions(item.status).includes(status)) {
      throw new RangeError(`Invalid demo task transition: ${item.status} → ${status}`);
    }
    return { ...item, status, updatedAt };
  });
  if (!found) throw new RangeError('Demo task was not found');
  return next;
}
