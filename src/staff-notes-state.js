export function staffNotesMutationPending(context) {
  return Boolean(context.staffNotesSaving || context.staffNotesDraft?.retryRequired || context.staffNotesDraft?.reviewRequired);
}
export function visibleStaffNoteConfirmation(context) {
  const confirmation = context.staffNotesConfirmed;
  return confirmation?.belongsTo() && context.staffCapabilitiesVerified && context.staffNotesRead
    && (context.staffNotesAccess === 'all' || context.staffNotesAccess === 'standard_only' && confirmation.note.classification === 'internal') ? confirmation.note : null;
}
