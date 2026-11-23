import { automationBrowserActionLine, parseAutomationBrowserForm } from './automation-browser-form.js';

export const AUTOMATION_STARTER_TEMPLATES=Object.freeze([
  Object.freeze({
    id:'new-claim-intake-review',
    name:'Revisión de claim nuevo',
    description:'Al entrar un claim en intake, propone una tarea interna para revisar la información inicial.',
    trigger:'claim.created',
    conditions:Object.freeze([{field:'stage',operator:'eq',value:'intake'}]),
    actions:Object.freeze([{type:'create_task_draft',title:'Revisar información inicial del claim',priority:'normal'}]),
  }),
  Object.freeze({
    id:'claim-stage-review-preparation',
    name:'Preparar revisión del claim',
    description:'Cuando cambia a review, propone una tarea para comprobar documentos y próximos pasos.',
    trigger:'claim.stage_changed',
    conditions:Object.freeze([{field:'toStage',operator:'eq',value:'review'}]),
    actions:Object.freeze([{type:'create_task_draft',title:'Comprobar documentos y próximos pasos',priority:'high'}]),
  }),
  Object.freeze({
    id:'high-priority-task-human-review',
    name:'Revisar tarea de prioridad alta',
    description:'Ante una tarea nueva de prioridad alta, prepara un aviso para aprobación humana.',
    trigger:'task.created',
    conditions:Object.freeze([{field:'priority',operator:'eq',value:'high'}]),
    actions:Object.freeze([{type:'request_human_approval',actionType:'email_draft',summary:'Preparar un aviso interno sobre la tarea de prioridad alta para revisión humana.'}]),
  }),
  Object.freeze({
    id:'blocked-task-follow-up',
    name:'Dar seguimiento a tarea bloqueada',
    description:'Al bloquearse una tarea, propone una nota de llamada interna para que el equipo la revise.',
    trigger:'task.status_changed',
    conditions:Object.freeze([{field:'toStatus',operator:'eq',value:'blocked'}]),
    actions:Object.freeze([{type:'request_human_approval',actionType:'call_note',summary:'Preparar una nota de llamada interna para revisar el bloqueo y acordar el siguiente paso.'}]),
  }),
]);

export function createAutomationDraftFromStarter(templateId,{id,now=Date.now(),knownFields={}}={}){
  const template=AUTOMATION_STARTER_TEMPLATES.find(item=>item.id===templateId);
  if(!template||typeof id!=='string'||!id.trim()||!Number.isFinite(now))return null;
  const conditionsText=template.conditions.map(condition=>`${condition.field}|${condition.operator}|${Array.isArray(condition.value)?condition.value.join(','):condition.value}`).join('\n');
  const actionsText=template.actions.map(automationBrowserActionLine).join('\n');
  const parsed=parseAutomationBrowserForm({name:template.name,trigger:template.trigger,conditionsText,actionsText,knownFields});
  if(!parsed.ok)return null;
  return {draftId:id,...parsed.value,status:'draft',version:1,createdAt:now,updatedAt:now,starterTemplateId:template.id};
}
