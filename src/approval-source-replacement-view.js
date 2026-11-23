import {canReplaceApprovalSource,prepareApprovalSourceReplacementAttempt,executeApprovalSourceReplacement} from './approval-source-replacement.js';
const uuid=/^[a-f0-9]{8}-[a-f0-9]{4}-[1-8][a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/i;
export function mountApprovalReplacementTools({root,item,workspace,actor,context,hasCapability,isCurrent,onResult,onNavigate,onChanged,onStale,request,english=false}){
  if(!item.taskSource||!isCurrent())return;
  const t=(es,en)=>english?en:es;
  workspace.replacementState||={context,attempts:{}};
  if(workspace.replacementState.context!==context)return;
  const state=workspace.replacementState.attempts[item.id]||={attempt:null,pending:false,busy:false,error:''};
  if(!state.attempt&&!uuid.test(item.replacesApprovalId??'')&&!uuid.test(item.replacementApprovalId??'')&&!canReplaceApprovalSource(item,{hasCapability}))return;
  const section=document.createElement('section');section.className='module-note local-approval-replacement';section.dataset.approvalReplacementTools='';section.setAttribute('aria-label',t('Procedencia y reposición de propuesta Task','Task proposal lineage and replacement'));
  const add=(tag,text,attrs={})=>{const node=document.createElement(tag);node.textContent=text;for(const [key,value] of Object.entries(attrs))node.setAttribute(key,value);section.append(node);return node;};
  const button=(label,callback)=>{const b=add('button',label,{type:'button',class:'btn sm'});b.disabled=state.busy;b.addEventListener('click',event=>{event.preventDefault();event.stopPropagation();if(isCurrent()&&!state.busy)callback()});return b;};
  const draw=()=>{
    if(!isCurrent())return;section.replaceChildren();
    if(uuid.test(item.replacesApprovalId??'')){
      add('p',t(`Esta propuesta reemplaza ${item.replacesApprovalId}. La decisión anterior permanece en su historial.`,`This proposal replaces ${item.replacesApprovalId}. The previous decision remains in its history.`));
      button(t('Consultar propuesta anterior','View previous proposal'),()=>onNavigate(item.replacesApprovalId));
    }
    if(uuid.test(item.replacementApprovalId??'')){
      add('p',t('Ya existe una propuesta sucesora. Consulta su estado actual; no se creará otra rama.','A successor proposal already exists. View its current state; another branch will not be created.'));
      button(t('Abrir propuesta sucesora','Open successor proposal'),()=>onNavigate(item.replacementApprovalId));
      return;
    }
    if(state.error)add('p',state.error,{role:'alert'});
    if(state.busy){add('p',t('Verificando el resultado autorizado…','Checking the authorized result…'),{role:'status'});return;}
    if(state.attempt){
      add('p',t('El resultado aún no está confirmado. Consultaremos primero el sucesor existente y conservaremos la misma clave y versión al reintentar.','The result is not confirmed yet. We will first check for an existing successor and retain the same key and version on retry.'),{role:'status'});
      button(t('Consultar resultado / reintentar','Check result / retry'),()=>void execute());return;
    }
    if(!canReplaceApprovalSource(item,{hasCapability}))return;
    add('p',t('Reponer crea un borrador diferente desde la Task actual. Conserva la decisión anterior y exige nueva revisión independiente; no crea una tarea.','Replacement creates a different draft from the current Task. It preserves the previous decision and requires new independent review; it does not create a Task.'));
    if(state.pending){
      add('p',t(`¿Confirmar reposición desde la versión ${item.taskSource.currentVersion} de la Task, conservando la propuesta ${item.id}?`,`Confirm replacement from Task version ${item.taskSource.currentVersion}, preserving proposal ${item.id}?`),{role:'status'});
      button(t('Confirmar nuevo borrador','Confirm new draft'),()=>{state.attempt=prepareApprovalSourceReplacementAttempt(item,{actor,context});state.pending=false;void execute()});
      button(t('Cancelar confirmación','Cancel confirmation'),()=>{state.pending=false;draw()});
    }else button(t('Reponer desde Task actual','Replace from current Task'),()=>{state.pending=true;draw()});
  };
  const execute=async()=>{
    if(!state.attempt||state.busy||!isCurrent())return;
    state.busy=true;state.error='';draw();
    const outcome=await executeApprovalSourceReplacement({attempt:state.attempt,request,isCurrent,hasCapability});
    state.busy=false;
    if(outcome.kind==='stale'){if(outcome.mayHaveCommitted)onStale();return;}
    if(!isCurrent())return;
    if(outcome.kind==='found'){delete workspace.replacementState.attempts[item.id];onResult(outcome);return;}
    if(outcome.kind==='changed'){
      state.attempt=null;state.pending=false;onChanged(outcome.predecessor);return;
    }
    state.error=t('No se pudo confirmar el resultado. No asumas que no hubo un cambio; consulta o reintenta la misma operación.','The result could not be confirmed. Do not assume that no change occurred; check or retry the same operation.');
    if([401,403,404].includes(outcome.status)){onChanged(null);return;}
    draw();
  };
  root.append(section);draw();
}
