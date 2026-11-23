// Shared authoring catalog. Synthetic browser previews do not emit API events.
export const AUTOMATION_EVENT_FIELDS = Object.freeze(Object.fromEntries(Object.entries({
  'claim.created': ['claimId', 'stage', 'lossType', 'region'],
  'claim.stage_changed': ['claimId', 'fromStage', 'toStage'],
  'task.created': ['taskId', 'claimId', 'clientId', 'parentType', 'priority', 'status'],
  'task.status_changed': ['taskId', 'claimId', 'clientId', 'parentType', 'fromStatus', 'toStatus', 'priority'],
  'task.assigned': ['taskId', 'claimId', 'clientId', 'parentType', 'fromAssigneeMembershipId', 'toAssigneeMembershipId', 'priority', 'status'],
  'task.due_date_changed': ['taskId', 'claimId', 'clientId', 'parentType', 'fromDueAt', 'toDueAt', 'priority', 'status'],
}).map(([trigger, fields]) => [trigger, Object.freeze(fields)])));

export const AUTOMATION_EVENT_OPTIONS = Object.freeze([
  ['claim.created', 'Claim creado'],
  ['claim.stage_changed', 'Etapa de claim cambiada'],
  ['task.created', 'Tarea creada'],
  ['task.status_changed', 'Estado de tarea cambiado'],
  ['task.assigned', 'Responsable de tarea cambiado'],
  ['task.due_date_changed', 'Fecha límite de tarea cambiada'],
].map(option => Object.freeze(option)));
