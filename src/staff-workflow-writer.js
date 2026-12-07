import {prepareWorkflowDraftCommand,projectStaffWorkflowDraft,prepareWorkflowActivationCommand,projectStaffWorkflowVersion,projectWorkflowActivationResult,isWorkflowActivation} from './staff-workflow-sdk.js';
import {createWorkflowWriteJournal,createWorkflowWriteBarrier,workflowCommandDigest} from './staff-workflow-write-journal.js';
import {parseWorkflowForm} from './workflow-form-state.js';
const reference=v=>({kind:v.kind,targetId:v.targetId,version:v.version,key:v.key,...(isWorkflowActivation(v.kind)?{targetVersion:v.targetVersion}:{})});
const sameConfig=(a,b)=>JSON.stringify([a.name,a.initialStage,a.stages,a.transitions])===JSON.stringify([b.name,b.initialStage,b.stages,b.transitions]);
const formFields=r=>({name:r?.name??'',initialStage:r?.initialStage??'',stagesText:r?r.stages.map(s=>s.key+'|'+s.label).join('\n'):'',transitionsText:r?r.transitions.map(e=>[e.key,e.from,e.to,e.requiredDocumentTypes.join(',')].join('|')).join('\n'):''});
const blank=()=>({form:null,review:null,proof:null,busy:false,message:'',errors:[],validationId:0,rejectionStatus:null});
export function createStaffWorkflowWriter({sdk,capabilities,getContext,current:readerCurrent,getSelected,getVersions=()=>[],onDenied=()=>{},onCommitted=async()=>true,onChange=()=>{},getStorage,nonce=()=>globalThis.crypto.randomUUID(),digest=workflowCommandDigest}){
 const journal=createWorkflowWriteJournal({getContext,...(getStorage?{getStorage}:{})}),barrier=createWorkflowWriteBarrier(journal);
 let state=blank(),attempt=null,epoch=0,disposed=false,storageFailed=false,validationCount=0;
 // A storage failure blocks writes, but must not hide an already obtained proof.
 const bound=(()=>{const auth=getContext(),agency=auth?.selectedAgency,values={agencyId:agency?.agencyId,membershipId:agency?.membershipId,role:agency?.role};return()=>{try{return !disposed&&getContext()===auth&&auth.mode==='workspace-unavailable'&&auth.selectedAgency===agency&&Object.entries(values).every(([k,v])=>agency[k]===v)&&readerCurrent()}catch{return false}}})();
 function redact(){epoch++;state=blank();attempt=null;storageFailed=false;barrier.release()}
 function emit(){if(!disposed)onChange()}
 function view(){if(!bound()){redact();return{...blank(),marker:null,storageError:false,canStart:false,canRetry:false,locked:true}}const pending=journal.read();return{...state,form:state.form?{...state.form,fields:{...state.form.fields}}:null,errors:[...state.errors],marker:pending.marker,storageError:Boolean(pending.error||storageFailed),canStart:!state.busy&&!state.form&&!pending.error&&!pending.marker&&!storageFailed&&barrier.canWrite(),canRetry:Boolean(!state.busy&&attempt&&pending.marker&&journal.matches(attempt.marker)),locked:Boolean(state.busy||state.form||pending.marker||pending.error||storageFailed||barrier.otherActive())}}
 const active=token=>bound()&&token===epoch;
 async function permission(token,kind){const snapshot=await capabilities();if(!active(token))return false;const role=getContext().selectedAgency.role;if(snapshot.role!==role||!Array.isArray(snapshot.capabilities)||!snapshot.capabilities.includes('workflows.manage'))throw Object.assign(Error('Workflow management access changed'),{status:403,workflowPermission:'manage'});if(isWorkflowActivation(kind)&&!snapshot.capabilities.includes('workflows.publish'))throw Object.assign(Error('Workflow publication access changed'),{status:403,workflowPermission:'publish'});return true}
 function failure(error){if(!bound()){redact();return}if([401,403].includes(error?.status)){redact();onDenied(error);return}state.message=state.rejectionStatus&&journal.read().marker?'writeRejected':error?.status===422?'writeNotPublishable':error?.code==='WORKFLOW_WRITE_STORAGE_UNAVAILABLE'?'storage':[404,409,412].includes(error?.status)?'writeChanged':journal.read().marker?'writeUncertain':'writeFailed';if(journal.read().marker)state.form=state.review=null;else if([404,409,412].includes(error?.status)){state.form=state.review=null;barrier.release()}}
 async function run(fn){if(!bound()||state.busy)return false;const token=epoch;state.busy=true;state.message='';emit();try{return await fn(token)}catch(error){if(active(token))failure(error);else if(!bound())redact();return false}finally{if(active(token)){state.busy=false;if(!state.form)barrier.release();emit()}else if(!bound()){redact();emit()}}}
 async function fresh(token,base){if(!await permission(token))return false;if(!base)return true;if(getSelected()!==base)throw Object.assign(Error('Selection changed'),{status:412});const record=await sdk.detail(base.id);if(!active(token))return false;if(getSelected()!==base||record.id!==base.id||record.version!==base.version||record.status!=='draft')throw Object.assign(Error('Draft changed'),{status:412});return true}
 async function freshActivation(token,form){
  if(!await permission(token,form.mode))return null;
  if(form.mode==='publish'){
   if(getSelected()!==form.selected)throw Object.assign(Error('Selection changed'),{status:412});
   const record=await sdk.detail(form.base.id);if(!active(token))return null;
   if(record.version!==form.base.version||record.status!=='draft'||!sameConfig(record,form.base)||getSelected()!==form.selected)throw Object.assign(Error('Draft changed'),{status:412});
   const preview=await sdk.preview(record);if(!active(token))return null;
   if(!preview.publishAuthorized)throw Object.assign(Error('Publication access changed'),{status:403});
   if(!preview.publishEnabled||preview.unreachableStages.length)throw Object.assign(Error('Draft is not publishable'),{status:422});
   return {preview};
  }
  if(!getVersions().includes(form.selected))throw Object.assign(Error('History selection changed'),{status:412});
  const pair=await sdk.activationHistory(form.base.id,form.base.version,{current:()=>active(token)&&getVersions().includes(form.selected)});if(!active(token))return null;
  const source=projectStaffWorkflowVersion(pair.source),latest=projectStaffWorkflowVersion(pair.latest);
  if(source.id!==form.base.id||source.version!==form.base.version||!sameConfig(source,form.base)||source.isCurrent||source.isLatestInLineage||latest.id!==source.id||!latest.isLatestInLineage||latest.version<=source.version||form.latest&&form.latest.version!==latest.version)throw Object.assign(Error('History changed'),{status:412});
  return {latest};
 }
 async function settle(token,marker,result){if(!active(token)||!journal.matches(marker))return false;
  if(!['committed','cancelled'].includes(result.state)){state.message=result.state==='legacy'?'writeLegacy':'writeUnknown';return false}
  state.rejectionStatus=null;state.proof=Object.freeze(isWorkflowActivation(marker.kind)?{state:result.state,kind:marker.kind,workflowId:result.workflowId,workflowVersion:result.workflowVersion,effectiveForNewClaims:typeof result.effectiveForNewClaims==='boolean'?result.effectiveForNewClaims:null}:{state:result.state,recordId:result.recordId});state.form=state.review=null;attempt=null;
  try{journal.retire(marker);storageFailed=false}catch{storageFailed=true;state.message=result.state==='committed'?'writeSavedStorage':'storage';return false}
  state.message=result.state==='committed'?(isWorkflowActivation(marker.kind)?'activationSaved':'writeSaved'):'writeCancelled';emit();
  if(result.state==='committed'){const proof=state.proof;try{const ok=await onCommitted(proof);if(active(token)&&state.proof===proof&&!ok)state.message='writeSavedRefresh'}catch(error){if(active(token)&&[401,403].includes(error?.status))failure(error);else if(active(token)&&state.proof===proof)state.message='writeSavedRefresh'}}
  return active(token);
 }
 async function dispatch(token,command,marker){if(!active(token)||!journal.matches(marker))return false;
  const send=async fn=>{try{return await fn()}catch(error){if(active(token)&&[400,404,405,406,409,410,412,413,415,422].includes(error?.status)){attempt=null;state.rejectionStatus=error.status}throw error}};
  if(isWorkflowActivation(command.kind)){const result=projectWorkflowActivationResult(await send(()=>sdk.writeActivation(command)),command);if(!active(token)||!await permission(token,command.kind)||!active(token)||!journal.matches(marker))return false;return settle(token,marker,{state:'committed',workflowId:result.workflow.id,workflowVersion:result.workflow.version,effectiveForNewClaims:result.effectiveForNewClaims})}
  const record=projectStaffWorkflowDraft(await send(()=>sdk.writeDraft(command)),command.kind==='update'?command.targetId:null);if(!active(token)||!await permission(token,command.kind)||!active(token)||!journal.matches(marker))return false;if(command.kind==='update'&&record.version<command.version)throw Error('Invalid version');return settle(token,marker,{state:'committed',recordId:record.id});
 }

 return Object.freeze({view,current:bound,
  async begin(mode='create',record=null){if(!['create','edit','archive','publish','rollback'].includes(mode)||!view().canStart||(mode==='create'?record!==null:mode==='rollback'?!getVersions().includes(record)||record?.isCurrent||record?.isLatestInLineage:record!==getSelected()||record?.status!=='draft')||!barrier.acquire(bound))return false;
   return run(async token=>{const base=mode==='create'?null:mode==='rollback'?projectStaffWorkflowVersion(record):projectStaffWorkflowDraft(record),form={mode,base,selected:record,fields:formFields(base)};
    if(isWorkflowActivation(mode)){const checked=await freshActivation(token,form);if(!checked)return false;Object.assign(form,checked)}else if(!await fresh(token,record))return false;
    state={...blank(),busy:true,form};return true});
  },
  edit(fields){if(isWorkflowActivation(state.form?.mode))return false;if(!bound()||state.busy||!state.form||state.review||journal.pending()||!barrier.owned())return false;if(!fields||Object.keys(fields).sort().join(',')!=='initialStage,name,stagesText,transitionsText'||!Object.values(fields).every(v=>typeof v==='string'))return false;state.form={...state.form,fields:{...fields}};state.errors=[];state.message='';return true},
  review(){if(!bound()||state.busy||!state.form||state.review||journal.pending()||!barrier.owned())return false;const form=state.form;try{
   if(form.selected&&(form.mode==='rollback'?!getVersions().includes(form.selected):getSelected()!==form.selected))throw Object.assign(Error('Selection changed'),{status:412});let fields;
   if(isWorkflowActivation(form.mode)){state.review=prepareWorkflowActivationCommand({kind:form.mode,targetId:form.base.id,version:form.mode==='publish'?form.base.version:form.latest.version,targetVersion:form.mode==='rollback'?form.base.version:null,key:nonce()});state.message='';emit();return true}
   if(form.mode==='archive')fields={status:'archived'};else{const parsed=parseWorkflowForm(form.fields);if(!parsed.ok){state.errors=parsed.errors;state.validationId=++validationCount;state.message='writeInvalid';emit();return false}fields=parsed.value}
   const command=prepareWorkflowDraftCommand({kind:form.mode==='create'?'create':'update',targetId:form.base?.id??null,version:form.base?.version??null,key:nonce(),fields});
   if(form.mode==='edit'){const base=prepareWorkflowDraftCommand({...command,fields:{name:form.base.name,initialStage:form.base.initialStage,stages:form.base.stages,transitions:form.base.transitions}});if(JSON.stringify(command.fields)===JSON.stringify(base.fields)){state.message='writeUnchanged';emit();return false}}
   state.review=command;state.message='';state.errors=[];emit();return true;
  }catch(error){failure(error);if(!journal.pending()&&state.form)state.message='writeInvalid';emit();return false}},
  back(){if(!bound()||state.busy||journal.pending())return false;state.review=null;state.message='';emit();return true},
  close(){if(!bound()||state.busy||journal.pending())return false;state=blank();attempt=null;barrier.release();emit();return true},
  async confirm(){if(!bound()||state.busy||!state.review||journal.pending()||!barrier.owned())return false;const command=state.review,form=state.form,selected=form.selected;
   return run(async token=>{if(!(isWorkflowActivation(command.kind)?await freshActivation(token,form):await fresh(token,selected))||state.review!==command)return false;const hash=await digest(command,{current:()=>active(token)&&state.review===command});if(!active(token)||state.review!==command)return false;const marker=journal.retain({...reference(command),digest:hash});attempt=Object.freeze({command,marker});state.form=state.review=null;return dispatch(token,command,marker)});
  },
  async recover(mode='read'){if(!['read','fence','retry'].includes(mode)||!bound()||state.busy)return false;const p=journal.read(),marker=p.marker;if(p.error||!marker||!barrier.acquire(bound,{marker}))return false;
   return run(async token=>{if(!await permission(token,marker.kind)||!journal.matches(marker))return false;
    const result=isWorkflowActivation(marker.kind)?await sdk.activationIntent(reference(marker),{cancel:mode==='fence'}):mode==='fence'?await sdk.cancelWriteIntent(reference(marker)):await sdk.writeIntent(reference(marker));if(!active(token)||!journal.matches(marker)||!await permission(token,marker.kind)||!active(token)||!journal.matches(marker))return false;
    if(['committed','cancelled'].includes(result.state))return settle(token,marker,result);
    if(mode==='retry'&&attempt&&journal.matches(attempt.marker)){
     const saved=attempt,hash=await digest(saved.command,{current:()=>active(token)&&attempt===saved&&journal.matches(marker)});if(!active(token)||hash!==marker.digest)throw Error('Command changed');if(!await permission(token,marker.kind)||!journal.matches(marker)||attempt!==saved)return false;return dispatch(token,saved.command,marker);
    }
    state.message=result.state==='legacy'?'writeLegacy':'writeUnknown';return false;
   });
  },
  dispose(){disposed=true;redact()}
 });
}
