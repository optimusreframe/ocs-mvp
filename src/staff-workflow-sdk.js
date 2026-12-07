import {validateWorkflowDraft} from '../packages/ocs-domain/src/workflow-drafts.js';
const uuid=/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const key=/^[a-z][a-z0-9_-]{0,39}$/;
const version=v=>Number.isSafeInteger(v)&&v>0;
const text=(v,max)=>typeof v==='string'&&v.length>0&&v.length<=max;
const closed=(v,keys,optional=[])=>Boolean(v&&typeof v==='object'&&!Array.isArray(v)&&[Object.prototype,null].includes(Object.getPrototypeOf(v))&&keys.every(k=>Object.hasOwn(v,k))&&Reflect.ownKeys(v).every(k=>typeof k==='string'&&[...keys,...optional].includes(k)&&Object.hasOwn(Object.getOwnPropertyDescriptor(v,k),'value')));
const invalid=()=>{throw Error('La respuesta del workflow no pasó la validación del cliente.');};
function config(value){
 if(!Array.isArray(value.stages)||!Array.isArray(value.transitions)||!value.stages.every(s=>closed(s,['key','label']))||!value.transitions.every(t=>closed(t,['key','from','to'],['requiredDocumentTypes'])))invalid();
 let data;try{data=validateWorkflowDraft({name:value.name??'Workflow',initialStage:value.initialStage,stages:value.stages,transitions:value.transitions})}catch{invalid()}
 if(data.name!==(value.name??'Workflow')||data.initialStage!==value.initialStage||data.stages.some((s,i)=>s.key!==value.stages[i].key||s.label!==value.stages[i].label)||data.transitions.some((s,i)=>['key','from','to'].some(k=>s[k]!==value.transitions[i][k])||new Set(value.transitions[i].requiredDocumentTypes??[]).size!==(value.transitions[i].requiredDocumentTypes??[]).length))invalid();
 return {initialStage:data.initialStage,stages:Object.freeze(data.stages.map(s=>Object.freeze(s))),transitions:Object.freeze(data.transitions.map(t=>Object.freeze({...t,requiredDocumentTypes:Object.freeze(t.requiredDocumentTypes)})))};
}
export function projectStaffWorkflowDraft(value,expectedId=null){
 const keys=['id','name','initialStage','stages','transitions','status','version','createdBy','updatedBy','createdAt','updatedAt'];
 if(!closed(value,keys)||!uuid.test(value.id)||expectedId!==null&&value.id!==expectedId||!text(value.name,120)||!version(value.version)||!['draft','published','archived'].includes(value.status)||!uuid.test(value.createdBy)||!uuid.test(value.updatedBy)||!['createdAt','updatedAt'].every(k=>typeof value[k]==='string'&&Number.isFinite(Date.parse(value[k]))))invalid();
 return Object.freeze({...value,...config(value)});
}
export function projectStaffWorkflowVersion(value){
 if(!closed(value,['id','version','status','isCurrent','isLatestInLineage','initialStage','stages','transitions'])||!uuid.test(value.id)||!version(value.version)||value.status!=='published'||typeof value.isCurrent!=='boolean'||typeof value.isLatestInLineage!=='boolean'||value.isCurrent&&!value.isLatestInLineage)invalid();
 return Object.freeze({...value,...config(value)});
}
function page(value,project){
 if(!closed(value,['items','nextCursor'])||!Array.isArray(value.items)||value.items.length>25||!(value.nextCursor===null||text(value.nextCursor,500)))invalid();
 const items=value.items.map(project),keys=items.map(v=>v.id+':'+(project===projectStaffWorkflowVersion?v.version:''));if(new Set(keys).size!==keys.length)invalid();
 return Object.freeze({items:Object.freeze(items),nextCursor:value.nextCursor});
}
function options(input,keys){if(!closed(input,[],keys)||input.cursor!==undefined&&input.cursor!==null&&!text(input.cursor,500))throw TypeError('Invalid workflow query.');}
// A command is an immutable copy of the reviewed fields. It contains no session
// authority; callers must check current context/capabilities before dispatch.
export function workflowWriteIdentity(input){
 if(!closed(input,['kind','targetId','version'])||!['create','update'].includes(input.kind)||(input.kind==='create'?input.targetId!==null||input.version!==null:typeof input.targetId!=='string'||!uuid.test(input.targetId)||!version(input.version)||input.version>2147483647))throw TypeError('Invalid workflow command identity.');
 return Object.freeze({kind:input.kind,targetId:input.targetId,version:input.version});
}
export function workflowWriteReference(input){
 if(!closed(input,['kind','targetId','version','key'])||typeof input.key!=='string'||!uuid.test(input.key))throw TypeError('Invalid workflow command key.');
 return Object.freeze({...workflowWriteIdentity({kind:input.kind,targetId:input.targetId,version:input.version}),key:input.key});
}
export function prepareWorkflowDraftCommand(input){
 if(!closed(input,['kind','targetId','version','key','fields']))throw TypeError('Invalid workflow command.');
 const ref=workflowWriteReference({kind:input.kind,targetId:input.targetId,version:input.version,key:input.key}),fields=input.fields;
 if(ref.kind==='update'&&closed(fields,['status'])&&fields.status==='archived')return Object.freeze({...ref,fields:Object.freeze({status:'archived'})});
 if(!closed(fields,['name','initialStage','stages','transitions'])||!text(fields.name,120)||fields.name!==fields.name.trim())throw TypeError('Invalid workflow command fields.');
 const projected=config(fields);return Object.freeze({...ref,fields:Object.freeze({name:fields.name,...projected})});
}
export function projectWorkflowWriteIntent(body,reference,{cancel=false}={}){
 const ref=workflowWriteReference(reference);
 if(!closed(body,['kind','targetId','version','state','recordId'])||['kind','targetId','version'].some(k=>body[k]!==ref[k])||!['unknown','legacy','committed','cancelled'].includes(body.state)||(cancel&&!['committed','cancelled'].includes(body.state))||(body.state==='committed'?typeof body.recordId!=='string'||!uuid.test(body.recordId)||ref.kind==='update'&&body.recordId!==ref.targetId:body.recordId!==null))invalid();
 return Object.freeze({...body});
}
export const isWorkflowActivation=kind=>kind==='publish'||kind==='rollback';
export function prepareWorkflowActivationCommand(input){
 if(!closed(input,['kind','targetId','version','targetVersion','key'])||!isWorkflowActivation(input.kind)||typeof input.targetId!=='string'||!uuid.test(input.targetId)||!version(input.version)||input.version>2147483647||typeof input.key!=='string'||!uuid.test(input.key)||(input.kind==='publish'?input.targetVersion!==null:!version(input.targetVersion)||input.targetVersion>=input.version))throw TypeError('Invalid workflow activation command.');
 return Object.freeze({kind:input.kind,targetId:input.targetId,version:input.version,targetVersion:input.targetVersion,key:input.key});
}
export function projectWorkflowActivationIntent(body,input,{cancel=false}={}){
 const ref=prepareWorkflowActivationCommand(input);
 if(!closed(body,['kind','targetId','version','targetVersion','state','workflowId','workflowVersion'])||['kind','targetId','version','targetVersion'].some(k=>body[k]!==ref[k])||!['unknown','legacy','committed','cancelled'].includes(body.state)||cancel&&!['committed','cancelled'].includes(body.state)||(body.state==='committed'?typeof body.workflowId!=='string'||!uuid.test(body.workflowId)||!version(body.workflowVersion)||ref.kind==='rollback'&&(body.workflowId!==ref.targetId||body.workflowVersion<=ref.version):body.workflowId!==null||body.workflowVersion!==null))invalid();
 return Object.freeze({...body});
}
export function projectWorkflowActivationResult(body,input){
 const command=prepareWorkflowActivationCommand(input),publish=command.kind==='publish';
 if(!closed(body,publish?['draft','workflow','effectiveForNewClaims','existingClaimsChanged','externalEffects']:['workflow','restoredFromVersion','effectiveForNewClaims','existingClaimsChanged','externalEffects'])||typeof body.effectiveForNewClaims!=='boolean'||body.existingClaimsChanged!==false||!Array.isArray(body.externalEffects)||body.externalEffects.length)invalid();
 if(publish){const draft=projectStaffWorkflowDraft(body.draft,command.targetId);if(draft.status!=='published'||draft.version<=command.version||!closed(body.workflow,['id','version','status','initialStage','stages','transitions']))invalid();const {isCurrent,isLatestInLineage,...snapshot}=projectStaffWorkflowVersion({...body.workflow,isCurrent:body.effectiveForNewClaims,isLatestInLineage:true});if(JSON.stringify([snapshot.initialStage,snapshot.stages,snapshot.transitions])!==JSON.stringify([draft.initialStage,draft.stages,draft.transitions]))invalid();return Object.freeze({...body,draft,workflow:Object.freeze(snapshot),externalEffects:Object.freeze([])})}
 const workflow=projectStaffWorkflowVersion(body.workflow);if(workflow.id!==command.targetId||workflow.version<=command.version||body.restoredFromVersion!==command.targetVersion||body.effectiveForNewClaims!==workflow.isCurrent)invalid();return Object.freeze({...body,workflow,externalEffects:Object.freeze([])});
}
export function createStaffWorkflowSdk({read,preview,write}){
 const call=async fn=>{try{return await fn()}catch(e){throw Object.assign(Error('No se pudo consultar el workflow.'),Number.isInteger(e.status)?{status:e.status}:{})}};
 return Object.freeze({
  async writeActivation(input){const command=prepareWorkflowActivationCommand(input),publish=command.kind==='publish',path=publish?'/v1/agency/workflow-drafts/'+command.targetId+'/publish':'/v1/agency/workflow-versions/'+command.targetId+'/rollback';return projectWorkflowActivationResult(await call(()=>write(path,{method:'POST',headers:{'idempotency-key':command.key,'if-match':`"${command.version}"`},body:publish?{}:{targetVersion:command.targetVersion}})),command);},
  async activationIntent(input,{cancel=false}={}){const ref=prepareWorkflowActivationCommand(input),base='/v1/agency/workflow-'+(ref.kind==='publish'?'publication':'rollback')+'-write-intent',body={targetId:ref.targetId,version:ref.version,...(ref.kind==='rollback'?{targetVersion:ref.targetVersion}:{})};return projectWorkflowActivationIntent(await call(()=>cancel?write(base+'/cancel',{method:'POST',headers:{'idempotency-key':ref.key},body}):read(base+'?'+new URLSearchParams(body),{'idempotency-key':ref.key})),ref,{cancel});},
  async activationHistory(id,targetVersion,{current=()=>true}={}){
   if(typeof id!=='string'||!uuid.test(id)||!version(targetVersion)||typeof current!=='function')throw TypeError('Invalid workflow history reference.');
   const cursors=new Set(),records=new Set();let cursor=null,source=null,latest=null;
   do{if(!current())throw Error('Workflow context changed');const params=new URLSearchParams({limit:'25'});if(cursor)params.set('cursor',cursor);const result=page(await call(()=>read('/v1/agency/workflow-versions?'+params)),projectStaffWorkflowVersion);if(!current())throw Error('Workflow context changed');
    for(const record of result.items){const key=record.id+':'+record.version;if(records.has(key))invalid();records.add(key);if(record.id!==id)continue;if(record.version===targetVersion)source=record;if(record.isLatestInLineage){if(latest)invalid();latest=record}}
    if(source&&latest){if(source.version>=latest.version||source.isLatestInLineage||!latest.isLatestInLineage)throw Object.assign(Error('Workflow changed'),{status:412});return Object.freeze({source,latest})}
    cursor=result.nextCursor;if(cursor){if(cursors.has(cursor))invalid();cursors.add(cursor)}
   }while(cursor);throw Object.assign(Error('Workflow history changed'),{status:412});
  },
  async writeDraft(input){
   const command=prepareWorkflowDraftCommand(input),isUpdate=command.kind==='update';
   const record=projectStaffWorkflowDraft(await call(()=>write('/v1/agency/workflow-drafts'+(isUpdate?'/'+command.targetId:''),{method:isUpdate?'PATCH':'POST',headers:{'idempotency-key':command.key,...(isUpdate?{'if-match':`"${command.version}"`}:{})},body:command.fields})),isUpdate?command.targetId:null);
   // Replay re-reads the current authorized record; it may already be archived
   // or published. A no-op update can legitimately keep the original version.
   if(isUpdate&&record.version<command.version)invalid();return record;
  },
  async writeIntent(input){const ref=workflowWriteReference(input),params=new URLSearchParams({kind:ref.kind});if(ref.kind==='update'){params.set('targetId',ref.targetId);params.set('version',String(ref.version))}return projectWorkflowWriteIntent(await call(()=>read('/v1/agency/workflow-draft-write-intent?'+params,{'idempotency-key':ref.key})),ref);},
  async cancelWriteIntent(input){const ref=workflowWriteReference(input);return projectWorkflowWriteIntent(await call(()=>write('/v1/agency/workflow-draft-write-intent/cancel',{method:'POST',headers:{'idempotency-key':ref.key},body:{kind:ref.kind,targetId:ref.targetId,version:ref.version}})),ref,{cancel:true});},
  async list(input={}){options(input,['status','q','cursor']);const {status='',q='',cursor=null}=input;if(status&&!['draft','archived','published'].includes(status)||typeof q!=='string'||q.length>100)throw TypeError('Invalid workflow filter.');const params=new URLSearchParams({limit:'25'});if(status)params.set('status',status);if(q.trim())params.set('q',q.trim());if(cursor)params.set('cursor',cursor);return page(await call(()=>read('/v1/agency/workflow-drafts?'+params)),v=>projectStaffWorkflowDraft(v));},
  async detail(id){if(!uuid.test(id))throw TypeError('Invalid workflow ID.');return projectStaffWorkflowDraft(await call(()=>read('/v1/agency/workflow-drafts/'+id)),id);},
  async versions(input={}){options(input,['cursor']);const params=new URLSearchParams({limit:'25'});if(input.cursor)params.set('cursor',input.cursor);return page(await call(()=>read('/v1/agency/workflow-versions?'+params)),projectStaffWorkflowVersion);},
  async preview(value){const draft=projectStaffWorkflowDraft(value),body=await call(()=>preview('/v1/agency/workflow-drafts/'+draft.id+'/preview',draft.version));
   if(!closed(body,['draftId','version','stageCount','transitionCount','unreachableStages','previewOnly','publishAuthorized','publishEnabled','claimRuntimeChanged','externalEffects'])||body.draftId!==draft.id||body.version!==draft.version||body.stageCount!==draft.stages.length||body.transitionCount!==draft.transitions.length||!Array.isArray(body.unreachableStages)||body.unreachableStages.some(k=>!key.test(k)||!draft.stages.some(s=>s.key===k))||new Set(body.unreachableStages).size!==body.unreachableStages.length||body.previewOnly!==true||typeof body.publishAuthorized!=='boolean'||body.publishEnabled!==(body.publishAuthorized&&draft.status==='draft'&&body.unreachableStages.length===0)||body.claimRuntimeChanged!==false||!Array.isArray(body.externalEffects)||body.externalEffects.length)invalid();
   return Object.freeze({...body,unreachableStages:Object.freeze([...body.unreachableStages]),externalEffects:Object.freeze([])});
  }
 });
}
