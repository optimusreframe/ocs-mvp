export function prepareAutomationScheduledCancelRetry(current, {
  actor,
  context,
  actionId,
  makeId = () => globalThis.crypto?.randomUUID?.(),
} = {}) {
  if (typeof actor !== 'string' || !actor || typeof context !== 'string' || !context || typeof actionId !== 'string' || !actionId) {
    throw new TypeError('A complete automation cancellation context is required.');
  }
  if (current?.actor === actor && current?.context === context && current?.actionId === actionId
    && typeof current.idempotencyKey === 'string' && current.idempotencyKey.length >= 16) return current;
  const idempotencyKey = makeId();
  if (typeof idempotencyKey !== 'string' || idempotencyKey.length < 16 || idempotencyKey.length > 200) {
    throw new TypeError('The automation cancellation key is invalid.');
  }
  return Object.freeze({ actor, context, actionId, idempotencyKey });
}
