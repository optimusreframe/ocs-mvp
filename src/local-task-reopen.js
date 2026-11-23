export { createStaffClaimsWorkspace as createTaskReopenClient } from './staff-claims-workspace.js';
const retryable = error => !Number.isInteger(error?.status) || [408,429].includes(error.status) || error.status >= 500;

export function renderTaskReopenForm({draft,blocked=false,en=false,onSubmit,onCancel}) {
  const node=(tag,text)=>{const n=document.createElement(tag);if(text)n.textContent=text;return n;};
  const form=node('form');form.className='staff-task-reopen';form.dataset.localTaskReopenControl='';form.setAttribute('aria-label',en?'Reopen completed task':'Reabrir tarea completada');
  const taskTitle=node('p',draft.task.title);taskTitle.dataset.portalTranslate='off';form.append(node('h3',en?'Reopen task':'Reabrir tarea'),taskTitle);
  const label=node('label',en?'Reason for reopening':'Motivo de reapertura'),reason=node('textarea');reason.name='reason';reason.dataset.volatileInput='';reason.maxLength=500;reason.required=true;reason.value=draft.reason;reason.disabled=blocked;label.append(reason);form.append(label);
  form.append(node('p',en?'The history records the reopening; the reason is not retained.':'El historial registra la reapertura; el motivo no se conserva.'));
  const checkLabel=node('label'),check=node('input');check.type='checkbox';check.dataset.volatileInput='';check.name='confirmReopen';check.required=true;check.checked=draft.confirmed;check.disabled=blocked;checkLabel.className='staff-task-checklist-option';checkLabel.append(check,document.createTextNode(en?'I confirm that the task should be open again.':'Confirmo que la tarea debe volver a estar abierta.'));form.append(checkLabel);
  const button=(text,fn)=>{const b=node('button',text);b.type='button';b.className='btn sm';b.dataset.localTaskReopenControl='';b.disabled=blocked;if(fn)b.addEventListener('click',e=>{e.preventDefault();e.stopPropagation();fn()});return b;};
  const confirm=button(en?'Confirm reopening':'Confirmar reapertura');confirm.type='submit';confirm.classList.add('primary');form.append(confirm,button(en?'Cancel reopening':'Cancelar reapertura',onCancel));
  form.addEventListener('input',()=>{reason.setCustomValidity('');draft.reason=reason.value;draft.confirmed=check.checked;});
  form.addEventListener('submit',e=>{e.preventDefault();e.stopPropagation();if(blocked||!form.reportValidity())return;if(!reason.value.trim()){reason.setCustomValidity(en?'Enter a reason for reopening.':'Escribe un motivo de reapertura.');reason.reportValidity();return;}if(check.checked)onSubmit(reason.value);});
  return form;
}

export async function persistTaskReopen(operation,{state,allowed,render,clearAttempt,reconcile,refresh,conflict,deny}) {
  const clear=()=>{clearAttempt(operation);if(state.pendingFormMutation===operation)state.pendingFormMutation=null;if(state.reopenDraft?.task.id===operation.taskId)state.reopenDraft=null;};
  if(!operation||state.busy||!operation.context.isCurrent()||(state.pendingFormMutation&&state.pendingFormMutation!==operation))return;
  if(!allowed()){clear();render();return;}
  state.busy=true;state.pendingFormMutation=operation;state.error='';render();let confirmed=false;
  try{
    await operation.client.reopenTask(operation.parents,operation.taskId,operation.version,operation.payload.reason,operation.key);confirmed=true;
    clearAttempt(operation);if(state.pendingFormMutation===operation)state.pendingFormMutation=null;
    const result=reconcile(operation); // Invalidate committed data even when the originating view is stale.
    if(!operation.context.isCurrent())return;
    if(!allowed()){clear();return;}
    clear();state.message='Reapertura confirmada.';
    if(result.status==='applied')await refresh(operation);
    if(operation.context.isCurrent()&&allowed())state.message='Reapertura confirmada.';
  }catch(error){
    if(!operation.context.isCurrent())return;
    if(!allowed()){clear();return;}
    if(confirmed){state.message='Reapertura confirmada.';state.error='La tarea se guardó, pero no se pudo actualizar la vista.';return;}
    if(!retryable(error)){
      clear();if([401,403,404].includes(error.status)){deny(error);return;}
      if(error.status===412){await conflict(operation.taskId);return;}
      state.error=`No se reabrió la tarea: ${error.message}`;
    }else state.error='La respuesta de reabrir la tarea pudo perderse. Reintenta la misma operación; sus campos están bloqueados.';
  }finally{if(operation.context.isCurrent()){state.busy=false;render();}}
}
