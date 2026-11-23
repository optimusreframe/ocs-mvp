import {captureStaffClaimMutationScope} from './staff-claim-assignment.js';
import {hasPendingStaffClaimWork} from './staff-core-claim-loader.js';

const labels={title:['Reabrir claim','Reopen claim'],denied:['Este expediente está cerrado. Tu permiso actual no permite reabrirlo.','This claim is closed. Your current permission does not allow reopening.'],help:['La reapertura requiere una transición permitida y un motivo auditado. El motivo sólo se conserva en memoria mientras revisas este intento.','Reopening requires an allowed transition and an audited reason. The reason stays in memory while you review this attempt.'],stage:['Etapa de destino','Destination stage'],choose:['Selecciona una etapa','Select a stage'],reason:['Motivo de reapertura','Reason for reopening'],review:['Revisar reapertura','Review reopening'],confirm:['Confirmar reapertura','Confirm reopening'],back:['Volver a editar','Back to editing'],cancel:['Descartar reapertura','Discard reopening'],invalid:['Selecciona una transición disponible y escribe un motivo de 1 a 500 caracteres.','Select an available transition and enter a reason of 1 to 500 characters.'],pending:['Hay una operación pendiente. Resuelve su resultado antes de iniciar otra reapertura.','An operation is pending. Resolve its outcome before starting another reopening.']};
const text=key=>labels[key][document.documentElement?.lang==='en'?1:0];
const node=(tag,content)=>{const n=document.createElement(tag);if(content!==undefined)n.textContent=content;return n;};

/** A reason proposal is bound to the verified Claim frame and remains in RAM.
 * The existing transition writer owns idempotency, ambiguity and refresh. */
export function renderStaffClaimReopening(context){
 const claim=context.staffClaimsDetail,workflow=context.staffWorkflowState;
 if(claim?.status!=='closed'||workflow?.status!=='closed'||workflow.version!==claim.version||!context.staffCapabilitiesVerified||!context.staffCanReadWorkflow||context.staffWorkflowReadDenied)return null;
 const section=node('section');section.className='ocs-staff-claim-operations';section.dataset.claimReopening='';section.dataset.portalTranslate='off';section.append(node('h3',text('title')));
 if(!context.staffClaimsCanWrite||!context.staffClaimsCanReopen){context.staffClaimReopenDraft=null;section.append(node('p',text('denied')));return section;}
 const scope=captureStaffClaimMutationScope(context),version=claim.version;
 const current=()=>scope.current()&&context.staffClaimsView==='detail'&&context.staffClaimsDetail?.version===version&&context.staffWorkflowState===workflow&&context.staffCapabilitiesVerified&&context.staffCanReadWorkflow&&!context.staffWorkflowReadDenied&&context.staffClaimsCanWrite&&context.staffClaimsCanReopen;
 const transitions=workflow.transitions.filter(t=>t.from===workflow.stage&&t.to!=='closed'&&t.ready);
 let draft=context.staffClaimReopenDraft;
 if(draft&&!draft.current()){context.staffClaimReopenDraft=null;draft=null;}
 const busy=()=>hasPendingStaffClaimWork(context);
 const button=(key,action,{allowBusy=false}={})=>{const b=node('button',text(key));b.type='button';b.className='btn sm';b.disabled=!current()||!allowBusy&&Boolean(busy());b.addEventListener('click',()=>{if(b.isConnected!==false&&!b.disabled&&current()&&(allowBusy||!busy()))action()});section.append(b);return b;};
 if(context.staffClaimMutationRetry){section.append(node('p',text('pending')));return section;}
 if(!transitions.length)return section;
 if(!draft){const begin=button('title',()=>{context.staffClaimReopenDraft={current,version,key:transitions.length===1?transitions[0].key:'',reason:'',review:false,error:''};context.renderStaffAuthGate();queueMicrotask(()=>{if(current())globalThis.document?.querySelector?.('[data-claim-reopen-reason]')?.focus()})});begin.dataset.claimReopenBegin='';return section;}
 section.append(node('p',text('help')));
 if(draft.review){
  const review=draft.review,selected=transitions.find(t=>t.key===review.key);section.append(node('p',`${text('stage')}: ${selected?.to??''}`),node('p',`${text('reason')}: ${review.reason}`));
  button('confirm',()=>{if(context.staffClaimReopenDraft!==draft||draft.review!==review||draft.key!==review.key||draft.reason!==review.reason||!selected)return;void context.transitionStaffClaim(review.key,review.reason)}).dataset.claimReopenConfirm='';
  button('back',()=>{draft.review=false;context.renderStaffAuthGate()});
 }else{
  const stageLabel=node('label',text('stage')),select=node('select');select.setAttribute('aria-label',text('stage'));select.disabled=Boolean(busy());const empty=node('option',text('choose'));empty.value='';select.append(empty);
  for(const transition of transitions){const option=node('option',transition.to);option.value=transition.key;option.selected=transition.key===draft.key;select.append(option)}select.value=draft.key;
  select.addEventListener('change',()=>{if(select.isConnected!==false&&current()&&context.staffClaimReopenDraft===draft&&!draft.review&&!busy()){draft.key=select.value;draft.error=''}});stageLabel.append(select);section.append(stageLabel);
  const reasonLabel=node('label',text('reason')),reason=node('textarea');reason.required=true;reason.maxLength=500;reason.rows=3;reason.value=draft.reason;reason.disabled=Boolean(busy());reason.dataset.claimReopenReason='';reason.setAttribute('aria-label',text('reason'));reason.addEventListener('input',()=>{if(reason.isConnected!==false&&current()&&context.staffClaimReopenDraft===draft&&!draft.review&&!busy()){draft.reason=reason.value;draft.error=''}});reasonLabel.append(reason);section.append(reasonLabel);
  button('review',()=>{if(!transitions.some(t=>t.key===draft.key)||!draft.reason.trim()||draft.reason.length>500){draft.error=text('invalid');context.renderStaffAuthGate();return}draft.reason=draft.reason.trim();draft.review=Object.freeze({key:draft.key,reason:draft.reason});draft.error='';context.renderStaffAuthGate()});
 }
 if(draft.error){const error=node('p',draft.error);error.setAttribute('role','alert');section.append(error)}
 button('cancel',()=>{context.staffClaimReopenDraft=null;context.renderStaffAuthGate()},{allowBusy:true});return section;
}
