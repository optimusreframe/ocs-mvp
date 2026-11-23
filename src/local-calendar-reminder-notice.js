import { attachCalendarReminderNotice } from './calendar-reminder-notice.js';
export function attachLocalCalendarReminderNotice(root, { state, auth, read, open, denied, active }) {
  const revision = state.request;
  const isCurrent = () => auth.isCurrent() && state.request === revision && !state.noticeDenied && active();
  attachCalendarReminderNotice(root, { slot: state, revision, isCurrent, read,
    blocked: () => state.busy || state.mutationBusy || state.form || Boolean(state.pendingMutation), open, onDenied: denied });
}
