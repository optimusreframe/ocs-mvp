import{staffTaskCommandPending}from'./staff-task-command-recovery.js';
import{staffChecklistCreationPending}from'./staff-checklist-creation-journal.js';
export const staffTaskMutationPending=context=>Boolean(staffTaskCommandPending(context)||context.staffTaskSaving||context.staffTaskMutationAttempt&&!(context.staffTaskMutationAttempt.kind==='checklist-create'&&staffChecklistCreationPending(context)));
export function visibleStaffTaskConfirmation(context){const result=context.staffTaskConfirmed;return result?.belongsTo()&&context.staffCapabilitiesVerified&&context.staffTasksRead&&(!context.staffClaimDetailReadIdentity||context.staffClaimDetailReadIdentity.current())?result.task:null;}
