import{captureStaffHomeClaimFocus}from'./staff-home-claim-focus.js';
import{createClaimTaskOperationBarrier}from'./task-operation-barrier.js';
import{captureStaffTaskMutationScope,staffTasksWritable,staffTaskPeerWorkIdle,reopenStaffTaskWithContext}from'./staff-task-mutations.js';
import{renderTaskReopenForm}from'./local-task-reopen.js';
const drafts=new WeakMap();
function erase(entry){for(const form of entry.forms){const reason=form.querySelector('[name="reason"]'),check=form.querySelector('[name="confirmReopen"]');if(reason)reason.value='';if(check)check.checked=false}entry.forms.clear();entry.draft.reason='';entry.draft.confirmed=false;entry.gate.release()}
export function clearStaffTaskReopen(context){const session=context.staffAuthSession,entry=session&&drafts.get(session);if(entry){erase(entry);drafts.delete(session)}}
export function renderStaffTaskReopen(context,task){
 const session=context.staffAuthSession;if(!session)return null;let entry=drafts.get(session);if(entry&&!entry.current()){clearStaffTaskReopen(context);entry=null}
 const en=document.documentElement?.lang==='en';
 if(entry?.task===task){
  for(const form of entry.forms){const input=form.querySelector('[name="reason"]');if(input)input.value=''}entry.forms.clear();
  const form=renderTaskReopenForm({draft:entry.draft,en,onSubmit:reason=>{if(!entry.current()||!entry.draft.confirmed)return;const current=entry.current;clearStaffTaskReopen(context);if(current())void reopenStaffTaskWithContext(context,task,reason,true)},onCancel:()=>{const focus=captureStaffHomeClaimFocus(document,{selector:'[data-claim-task-reopen-action="'+task.id+'"]'});clearStaffTaskReopen(context);context.renderStaffAuthGate();queueMicrotask(()=>focus.finish(()=>entry.current(),context.staffAuthGate))}});form.querySelector('[name="reason"]').setAttribute('data-claim-task-reopen-reason','');entry.forms.add(form);return form;
 }
 if(!context.staffCapabilitiesVerified||!context.staffTasksRead||!context.staffTasksWrite||!context.staffTasksReopen||task.status!=='done')return null;
 const button=document.createElement('button');button.type='button';button.className='btn sm';button.setAttribute('data-claim-task-reopen-action',task.id);button.textContent=en?'Reopen completed task':'Reabrir tarea completada';button.disabled=!staffTasksWritable(context);const scope=captureStaffTaskMutationScope(context),version=task.version;
 button.addEventListener('click',()=>{
  if(!scope.permitted()||!context.staffTasksReopen||!staffTasksWritable(context)||context.staffTaskPage?.items.find(row=>row.id===task.id)!==task||task.version!==version||task.status!=='done')return;
  clearStaffTaskReopen(context);const gate=createClaimTaskOperationBarrier(context),current=()=>scope.permitted()&&context.staffTasksReopen&&context.staffTaskPage?.items.find(row=>row.id===task.id)===task&&task.version===version&&task.status==='done'&&!context.staffTaskReadBlocked&&!context.staffTaskLoading&&staffTaskPeerWorkIdle(context,{allowTaskOperation:gate});
  if(!gate.acquire(scope.identity))return;drafts.set(session,{task,gate,current,draft:{task,reason:'',confirmed:false},forms:new Set()});const focus=captureStaffHomeClaimFocus(document,{selector:'[data-claim-task-reopen-reason]'});context.renderStaffAuthGate();queueMicrotask(()=>focus.finish(current,context.staffAuthGate));
 });return button;
}
