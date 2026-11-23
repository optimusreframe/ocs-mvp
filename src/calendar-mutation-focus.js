import { captureReplacementFocus } from './task-mutation-focus.js';
const activeCaptures=new WeakMap();
// Only Staff captures coordinate with the Staff renderer. Local demo Calendar
// captures must never suppress the authentication gate's default focus.
export function hasActiveCalendarReplacementFocus(document){
 return [...(activeCaptures.get(document)||[])].some(capture=>capture.isCurrent());
}
const visible = node => Boolean(node && node.isConnected !== false && !node.disabled
  && !node.closest?.('[hidden],[inert],[aria-hidden="true"]')
  && (typeof node.getClientRects !== 'function' || node.getClientRects().length));
export function captureCalendarMutationFocus(document, isCurrent, { origin = document.activeElement, targetKey = null } = {}) {
  const panel = origin?.closest?.('[data-calendar-focus-panel]');
  const key = origin?.dataset?.calendarFocusKey;
  if (!panel || !key) return { restore() {}, dispose() {} };
  const kind = panel.dataset.calendarFocusPanel;
  const record = origin.dataset.calendarFocusRecord;
  const focus=captureReplacementFocus(document, origin, isCurrent, () => {
    const currentPanel = [...document.querySelectorAll('[data-calendar-focus-panel]')]
      .find(node => node.dataset.calendarFocusPanel === kind && visible(node));
    const targets = [...(currentPanel?.querySelectorAll('[data-calendar-focus-key]') || [])].filter(visible);
    return targets.find(node => node.dataset.calendarFocusKey === (targetKey || key))
      || targets.find(node => record && node.dataset.calendarFocusKey === `record:${record}`)
      || targets.find(node => node.dataset.calendarFocusFallback !== undefined);
  });
  if(kind!=='staff')return focus;
  const captures=activeCaptures.get(document)||new Set(),capture={isCurrent};
  captures.add(capture);activeCaptures.set(document,captures);
  return{restore(){const restored=focus.restore();if(restored&&isCurrent())document.activeElement?.scrollIntoView?.({block:'center',inline:'nearest'});return restored},dispose(){try{focus.dispose()}finally{captures.delete(capture);if(!captures.size)activeCaptures.delete(document)}}};
}
