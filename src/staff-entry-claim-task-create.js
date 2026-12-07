import { appendTaskCreateFields } from './task-create-fields.js';
import { taskAssigneeChoiceLabel } from './task-assignee-reference.js';
import { createTaskOperationBarrier, claimTaskCreationAllowance } from './task-operation-barrier.js';
import { readTaskCreationJournal, retainTaskCreationJournal, retireTaskCreationJournal, taskCreationFieldsDigest } from './staff-task-creation-journal.js';
import { projectClaimTaskReadRecord } from './staff-task-read-reference.js';

export function claimTaskCreation({client,claimId,getContext,getStorage,read,node,button,body,doc,t,page,detail,canWrite}) {
  const owner=getContext(), agency=owner.selectedAgency;
  const context={staffAuthSession:{snapshot:owner},staffClaimsDetail:{id:claimId},
    get staffTaskCreationStorage(){return getStorage?.();}};
  const barrier=createTaskOperationBarrier({getContext,getStorage});
  const language=t('es','en');
  const changed=()=>Error('The reviewed task context changed.');
  const current=live=>live() && getContext()===owner && owner.selectedAgency===agency;
  const state=()=>readTaskCreationJournal(context);
  const allowance=marker=>marker && claimTaskCreationAllowance(context,'task-create',marker.key);
  function owns(marker,live) {
    const latest=state().marker;
    if (!current(live) || latest?.key!==marker.key || latest.role!==agency.role || latest.digest!==marker.digest || latest.createdAt!==marker.createdAt) throw changed();
  }
  async function proof(marker,live,cancel=false) {
    owns(marker,live);
    const method=cancel?'cancelTaskCreationIntent':'readTaskCreationIntent';
    const receipt=await client[method](claimId,marker.key);
    owns(marker,live);
    if(receipt.claimId!==claimId)throw changed();
    if(receipt.state!=='created')return {receipt,marker};
    const item=projectClaimTaskReadRecord(await client.readTask(receipt.taskId),claimId);
    owns(marker,live);
    if(item.id!==receipt.taskId)throw changed();
    return {receipt,marker,item};
  }
  function finish(result,parentVersion) {
    const {receipt,marker,item}=result;
    if(receipt.state==='unknown'){ recovery(marker,parentVersion,true); return; }
    if(!['created','cancelled'].includes(receipt.state))throw changed();
    retireTaskCreationJournal(context,marker.key);
    if(item) detail(item,'created');
    else page();
  }
  function lookup(marker,parentVersion,cancel) {
    void read(async(live,authorize)=>{
      if(!barrier.acquireRecovery(()=>current(live)))throw changed();
      try {
        if(cancel)await authorize();
        return await proof(marker,live,cancel);
      } finally {barrier.release();}
    },finish,cancel?'create':null,parentVersion);
  }
  function recovery(marker,parentVersion,unknown=false) {
    body.append(node('p',t('Hay una creación pendiente de verificar.','A task creation needs verification.')),
      button(t('Consultar creación original','Check original creation'),()=>lookup(marker,parentVersion,false)));
    if(unknown && canWrite())body.append(
      button(t('Reintroducir datos originales','Re-enter original fields'),()=>form(parentVersion,marker)),
      button(t('Revisar cancelación de creación','Review cancellation of creation'),()=>{
        body.replaceChildren(node('p',t('Cancelar esta creación pendiente.','Cancel this pending creation.')),
          button(t('Confirmar cancelación de creación','Confirm cancellation of creation'),()=>lookup(marker,parentVersion,true)),
          button(t('Volver a las tareas','Back to tasks'),page));
      }));
  }
  function review(fields,member,choices,cursor,parentVersion,pending) {
    const priority={low:t('Baja','Low'),normal:'Normal',high:t('Alta','High'),urgent:t('Urgente','Urgent')};
    body.replaceChildren(node('h4',t('Revisar nueva tarea','Review new task')),node('p',fields.title),
      node('p',taskAssigneeChoiceLabel(member,choices,language)),node('p',priority[fields.priority]),
      node('p',fields.dueAt?new Date(fields.dueAt).toLocaleString(language):t('Sin fecha límite','No due date')),
      node('p',fields.checklistRequired?t('Checklist obligatorio','Checklist required'):t('Checklist opcional','Optional checklist')));
    body.append(button(t('Confirmar creación de tarea','Confirm task creation'),()=>{
      void read(async(live,authorize)=>{
        const allowed=allowance(pending);
        if(!barrier.acquire(()=>current(live),allowed))throw changed();
        try {
          const refreshed=await client.readTaskAssignees(claimId,{cursor});
          const same=refreshed.items.find(x=>x.membershipId===member.membershipId);
          if(!same || same.role!==member.role || same.displayLabel!==member.displayLabel)throw changed();
          const digest=await taskCreationFieldsDigest(fields);
          await authorize();
          if(!current(live) || !barrier.canWrite(allowed))throw changed();
          if(pending && digest!==pending.digest)throw changed();
          const marker=retainTaskCreationJournal(context,pending?.key??crypto.randomUUID(),digest);
          let result=await proof(marker,live);
          if(result.receipt.state!=='unknown')return result;
          await authorize();
          owns(marker,live);
          if(!barrier.canWrite(allowance(marker)))throw changed();
          const created=await client.createTask(claimId,fields,marker.key);
          owns(marker,live);
          result=await proof(marker,live);
          if(!result.item || result.item.id!==created.id)throw changed();
          return result;
        } finally {barrier.release();}
      },finish,'create',parentVersion);
    }),button(t('Descartar esta revisión','Discard review'),page));
  }
  function form(parentVersion,pending=null,cursors=[null],draft={}) {
    const cursor=cursors.at(-1);
    void read(()=>client.readTaskAssignees(claimId,{cursor}),choices=>{
      if(choices.nextCursor && (!choices.items.length || cursors.includes(choices.nextCursor)))throw changed();
      const container=node('div'), controls=appendTaskCreateFields({doc,form:container,fields:draft,assignees:choices.items,lang:language});
      const values=()=>({title:controls.title.value.trim(),assigneeMembershipId:controls.assigneeMembershipId.value,
        priority:controls.priority.value,checklistRequired:controls.checklistRequired.checked,dueAt:controls.dueAt.value});
      const browse=next=>form(parentVersion,pending,next,{...values(),assigneeMembershipId:''});
      body.append(container);
      if(cursors.length>1)body.append(button(t('Responsables anteriores','Previous assignees'),()=>browse(cursors.slice(0,-1))));
      if(choices.nextCursor)body.append(button(t('Más responsables','More assignees'),()=>browse([...cursors,choices.nextCursor])));
      const error=node('p');error.setAttribute('role','status');
      body.append(button(t('Revisar nueva tarea','Review new task'),()=>{
        const fields=values(),member=choices.items.find(x=>x.membershipId===fields.assigneeMembershipId);
        if(!fields.title || fields.title.length>200 || !member || fields.dueAt && !Number.isFinite(Date.parse(fields.dueAt))){
          error.textContent=t('Verifica el título, el responsable y la fecha.','Check the title, assignee and date.');return;
        }
        fields.dueAt=fields.dueAt?new Date(fields.dueAt).toISOString():null;
        review(fields,member,choices.items,cursor,parentVersion,pending);
      }),error,button(t('Volver a las tareas','Back to tasks'),page));
    },'create',parentVersion);
  }
  return {
    list(parentVersion) {
      const {marker,error}=state();
      if(marker && marker.role===agency.role){recovery(marker,parentVersion);return;}
      if(canWrite() && !error && !marker && barrier.canWrite(null))body.append(
        button(t('Crear tarea','Create task'),()=>form(parentVersion)));
    },
    dispose(){barrier.release();},
  };
}
