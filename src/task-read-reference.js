import {projectTaskAssigneeReference} from './task-assignee-reference.js';
const uuid=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
// Optional only for older transports/internal core-only mutation recovery records.
// A missing reference never authorizes a directory lookup or reuses a previous owner's name.
export function projectTaskReadRecord(task,projectCore){
  const core=projectCore(task);
  if(task.assigneeReference===undefined)return Object.freeze(core);
  if(task.assigneeReference===null)return Object.freeze({...core,assigneeReference:null});
  const reference=task.assigneeReference;
  if(!uuid.test(reference.membershipId)||reference.membershipId!==task.assigneeMembershipId||!Number.isSafeInteger(reference.membershipVersion)||reference.membershipVersion<1)throw Error('La referencia del responsable no es válida. Relee la tarea.');
  return Object.freeze({...core,assigneeReference:Object.freeze({...projectTaskAssigneeReference(reference,{requireDisplayLabel:true}),membershipVersion:reference.membershipVersion})});
}
export function taskReadReferenceFollows(task,previous){
  const next=task.assigneeReference,prior=previous.assigneeReference;
  if(task.assigneeMembershipId!==previous.assigneeMembershipId||!next||!prior)return true;
  return next.membershipVersion>prior.membershipVersion||next.membershipVersion===prior.membershipVersion&&next.role===prior.role&&next.displayLabel===prior.displayLabel;
}
export function taskReadAssigneeLabel(task,language='es'){
  if(!task.assigneeMembershipId)return language==='en'?'Unassigned':'Sin responsable';
  const reference=task.assigneeReference;
  const role=(language==='en'?{agency_admin:'Admin',adjuster:'Adjuster',assistant:'Assistant',accounting:'Accounting'}:{agency_admin:'Admin',adjuster:'Ajustador',assistant:'Asistente',accounting:'Contabilidad'})[reference?.role];
  const name=reference?.displayLabel||(language==='en'?'Unlabeled member':'Miembro sin etiqueta');
  // Always retain the complete ID: equal names can be on different pages or unavailable.
  return `${name}${role?` · ${role}`:''} · ${task.assigneeMembershipId}`;
}
