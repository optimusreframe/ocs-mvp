export function scheduledAutomationHistoryButtonState({ actionId = '', busyActionId = '' } = {}) {
  const hasSelection = typeof actionId === 'string' && actionId.trim().length > 0;
  const loading = hasSelection && busyActionId === actionId;
  return { loading, disabled: !hasSelection || Boolean(busyActionId) };
}
