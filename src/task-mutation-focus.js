// Preserve user intent when a focused control is replaced by an asynchronous render.
export function captureReplacementFocus(document, origin, isCurrent, resolveTarget) {
  let cancelled = false;
  const onFocus = event => { if (event.target !== origin) cancelled = true; };
  const onPointer = event => { if (event.target !== origin && !origin.contains?.(event.target)) cancelled = true; };
  document.addEventListener('focusin', onFocus, true);
  document.addEventListener('pointerdown', onPointer, true);
  return {
    restore() {
      if (cancelled || !isCurrent() || origin.isConnected || document.activeElement !== document.body) return false;
      const target = resolveTarget();
      if (!target || target.disabled || target.closest('[hidden]')) return false;
      target.focus();return document.activeElement === target;
    },
    dispose() {
      document.removeEventListener('focusin', onFocus, true);
      document.removeEventListener('pointerdown', onPointer, true);
    },
  };
}

export function captureTaskMutationFocus(document, taskId, isCurrent) {
  const origin = document.activeElement;
  if (origin?.dataset?.taskId !== taskId || origin.dataset.localApiTaskStatus === undefined
      || !origin.closest?.('.local-api-tasks-panel')) return { restore() {}, dispose() {} };
  return captureReplacementFocus(document, origin, isCurrent, () => {
    const panel = document.querySelector('#tasks .local-api-tasks-panel');
    return [...(panel?.querySelectorAll('[data-local-task-focus]') || [])]
      .find(node => node.dataset.localTaskFocus === taskId && !node.closest('[hidden]'))
      || panel?.querySelector('[data-local-api-task-view][aria-pressed="true"]');
  });
}
