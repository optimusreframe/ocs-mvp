const roles={agency_admin:'Admin',adjuster:'Adjuster',assistant:'Assistant',accounting:'Accounting'};
export function taskAssigneeDisplayLabelValid(value,{optional=false}={}){return optional&&value===undefined||value===null||typeof value==='string'&&value.length>=1&&value.length<=120&&value.trim()===value&&!/[\x00-\x1f\x7f]/.test(value);}
export function projectTaskAssigneeReference(member,{requireDisplayLabel=false}={}){
  if(!member||typeof member.membershipId!=='string'||!member.membershipId||!Object.hasOwn(roles,member.role)||!taskAssigneeDisplayLabelValid(member.displayLabel,{optional:!requireDisplayLabel}))throw Error('La página de responsables de tareas no es válida. Relee los responsables.');
  return Object.freeze({membershipId:member.membershipId,role:member.role,displayLabel:member.displayLabel??null});
}
const key=member=>`${(member.displayLabel??'').normalize('NFC').toLocaleLowerCase('en')}|${member.role}`;
export function taskAssigneeChoiceLabel(member,choices=[],language='es'){
  const name=member.displayLabel|| (language==='en'?'Unlabeled member':'Miembro sin etiqueta'),role=(language==='es'?{agency_admin:'Admin',adjuster:'Ajustador',assistant:'Asistente',accounting:'Contabilidad'}:roles)[member.role]||member.role;
  const duplicate=choices.some(other=>other.membershipId!==member.membershipId&&key(other)===key(member));
  return `${name} · ${role}${!member.displayLabel||duplicate?` · ${member.membershipId}`:''}`;
}
export function setTaskAssigneeChoiceLabel(option,member,choices=[],language='es'){option.textContent=taskAssigneeChoiceLabel(member,choices,language);option.setAttribute('data-portal-translate','off');}
