import { captureReplacementFocus } from './task-mutation-focus.js';

export function captureWorkflowStudioFocus(document, screen, context) {
  const origin = document.activeElement;
  const key = origin?.dataset?.workflowFocusKey;
  if (!key || !screen.contains(origin) || screen.dataset.workflowFocusContext !== context) {
    return { restore() { return false; }, dispose() {} };
  }
  const selection = typeof origin.selectionStart === 'number'
    ? [origin.selectionStart, origin.selectionEnd, origin.selectionDirection] : null;
  const visible = node => {
    if (!node || node.disabled || node.hidden || node.closest('[hidden]')) return false;
    const style = document.defaultView?.getComputedStyle(node);
    return !style || style.display !== 'none' && style.visibility !== 'hidden';
  };
  const intent = captureReplacementFocus(document, origin,
    () => screen.isConnected && screen.classList.contains('active') && screen.dataset.workflowFocusContext === context,
    () => {
      const controls = [...screen.querySelectorAll('[data-workflow-focus-key]')];
      return [key, 'access-retry', 'draft-refresh', 'heading']
        .map(value => controls.find(node => node.dataset.workflowFocusKey === value && visible(node))).find(Boolean);
    });
  return {
    restore() {
      const restored = intent.restore(), target = document.activeElement;
      if (restored && selection && target?.dataset?.workflowFocusKey === key && target.setSelectionRange) {
        try { target.setSelectionRange(...selection); } catch { /* Non-text inputs have no selection. */ }
      }
      return restored;
    },
    dispose() { intent.dispose(); }
  };
}
