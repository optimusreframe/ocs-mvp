import { attachCalendarReminderNotice } from './calendar-reminder-notice.js';
export function attachStaffCalendarReminderNotice(root, context) {
  if (!context.staffClaimsDetail?.id || !context.staffCapabilitiesVerified || !context.staffCalendarRead || typeof context.staffClaimsClientForSession !== 'function' || !context.staffCalendarPagination || context.staffCalendarLoading || context.staffCalendarSaving) return;
  const auth = context.staffAuthSession.snapshot, claimId = context.staffClaimsDetail?.id, generation = context.staffClaimsGeneration, revision = context.staffCalendarPagination;
  const isCurrent = () => context.staffAuthSession.snapshot === auth && context.staffClaimsDetail?.id === claimId && context.staffClaimsGeneration === generation && context.staffCalendarPagination === revision && context.staffCapabilitiesVerified && context.staffCalendarRead;
  attachCalendarReminderNotice(root, { slot: context.staffAuthSession, revision, claimId, isCurrent,
    read: async () => { const client = await context.staffClaimsClientForSession(); if (!isCurrent()) return; return client.readCalendarReminderBacklog({ claimId, limit: 1 }); },
    blocked: () => context.staffCalendarLoading || context.staffCalendarSaving || context.staffCalendarFormOpen || Boolean(context.staffCalendarPendingMutation),
    open: () => context.staffCalendarEventType === 'reminder_backlog' ? context.loadStaffClaimCalendar() : context.setStaffCalendarEventType('reminder_backlog'),
    onDenied: error => error.status === 401 ? context.handleStaffCalendarUnauthorized(error, generation) : context.redactStaffCalendarAfterDeniedRead(error.message),
  });
}
