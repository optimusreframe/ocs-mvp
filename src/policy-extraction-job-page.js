const uuidPattern=/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const statusValues=new Set(['queued','processing','succeeded','failed','cancelled']);
const failureValues=new Set(['provider_unavailable','timeout','rate_limited','worker_interrupted','provider_rejected','invalid_result','source_changed','permission_changed','cancelled']);
const jobKeys=['id','agencyId','clientId','documentId','status','attempts','availableAt','draftId','engine','failureCode','createdAt','updatedAt'];
const engineKeys=['provider','model','version'];
const draftKeys=['id','agencyId','clientId','documentId','sourceMethod','engine','candidates','acceptedFields','reviewNote','status','version','createdBy','reviewedBy','reviewedAt','appliedBy','appliedAt','createdAt','updatedAt'];
const candidateFieldLimits={client:{displayName:200,email:254,phone:40},property:{addressLine1:200,city:100,region:2,postalCode:16},policy:{carrierName:120,policyNumber:100,effectiveDate:10,expirationDate:10},mortgage:{lenderName:160,loanStatus:24,escrowStatus:24},claim:{lossType:40,lossDate:10}};
const isRecord=value=>Boolean(value)&&typeof value==='object'&&!Array.isArray(value);
const hasExactKeys=(value,keys)=>isRecord(value)&&Object.keys(value).sort().join(',')===[...keys].sort().join(',');
const isDate=value=>typeof value==='string'&&Number.isFinite(Date.parse(value));

export function validatePolicyExtractionJobPage(value,{agencyId,clientId,documentId,limit=100}={}){
  if(!isRecord(value)||Object.keys(value).sort().join(',')!=='items,nextCursor'||!Array.isArray(value.items)||value.items.length>limit||!(value.nextCursor===null||(typeof value.nextCursor==='string'&&value.nextCursor.length<=500)))throw new TypeError('La respuesta del historial de extracción no es válida.');
  const items=value.items.map(job=>{
    if(!hasExactKeys(job,jobKeys)||!uuidPattern.test(job.id)||!uuidPattern.test(job.agencyId)||!uuidPattern.test(job.clientId)||!uuidPattern.test(job.documentId)||job.agencyId!==agencyId||job.clientId!==clientId||job.documentId!==documentId||!statusValues.has(job.status)||!Number.isInteger(job.attempts)||job.attempts<0||job.attempts>10||!isDate(job.availableAt)||!(job.draftId===null||uuidPattern.test(job.draftId))||!(job.failureCode===null||failureValues.has(job.failureCode))||!isDate(job.createdAt)||!isDate(job.updatedAt))throw new TypeError('El historial incluye un job fuera del cliente o con campos no permitidos.');
    let engine=null;
    if(job.engine!==null){if(!hasExactKeys(job.engine,engineKeys)||!['openai','anthropic'].includes(job.engine.provider)||typeof job.engine.model!=='string'||job.engine.model.length<1||job.engine.model.length>101||typeof job.engine.version!=='string'||job.engine.version.length<1||job.engine.version.length>101)throw new TypeError('Los metadatos del motor de extracción no son válidos.');engine={...job.engine}}
    return {...job,engine};
  });
  return {items,nextCursor:value.nextCursor};
}

export function appendPolicyExtractionJobPage(previous,next){
  const byId=new Map((previous?.items||[]).map(item=>[item.id,item]));
  for(const item of next.items)byId.set(item.id,item);
  return {items:[...byId.values()].sort((a,b)=>b.createdAt.localeCompare(a.createdAt)||b.id.localeCompare(a.id)),nextCursor:next.nextCursor};
}

export function findPolicyExtractionJobDraft(job,drafts){
  if(job?.status!=='succeeded'||!job.draftId||!Array.isArray(drafts))return null;
  return drafts.find(draft=>draft?.id===job.draftId&&draft.agencyId===job.agencyId&&draft.clientId===job.clientId&&draft.documentId===job.documentId)||null;
}

export function validatePolicyExtractionDraftDetail(value,{agencyId,clientId,documentId,draftId}={}){
  if(!hasExactKeys(value,draftKeys)||!uuidPattern.test(value.id)||value.id!==draftId||value.agencyId!==agencyId||value.clientId!==clientId||value.documentId!==documentId||!uuidPattern.test(value.createdBy)||!(value.reviewedBy===null||uuidPattern.test(value.reviewedBy))||!(value.appliedBy===null||uuidPattern.test(value.appliedBy))||!['manual_entry','automated','demo_simulation'].includes(value.sourceMethod)||!['draft','pending_review','approved','rejected','applied'].includes(value.status)||!Number.isSafeInteger(value.version)||value.version<1||!(value.reviewNote===null||typeof value.reviewNote==='string'&&value.reviewNote.length<=1000)||!isDate(value.createdAt)||!isDate(value.updatedAt)||!(value.reviewedAt===null||isDate(value.reviewedAt))||!(value.appliedAt===null||isDate(value.appliedAt))||!Array.isArray(value.acceptedFields)||value.acceptedFields.length>30||!value.acceptedFields.every(field=>typeof field==='string'&&field.length<=80)||!isRecord(value.candidates)||Object.keys(value.candidates).some(group=>!candidateFieldLimits[group])){
    throw new TypeError('El borrador de extracción no coincide con el job o su alcance autorizado.');
  }
  if((value.sourceMethod==='manual_entry'||value.sourceMethod==='demo_simulation')&&value.engine!==null||value.sourceMethod==='automated'&&(!hasExactKeys(value.engine,engineKeys)||!['openai','anthropic'].includes(value.engine.provider)||typeof value.engine.model!=='string'||value.engine.model.length<1||value.engine.model.length>101||typeof value.engine.version!=='string'||value.engine.version.length<1||value.engine.version.length>101))throw new TypeError('Los metadatos del borrador de extracción no son válidos.');
  for(const [group,fields] of Object.entries(value.candidates)){
    if(!isRecord(fields)||Object.entries(fields).some(([name,candidate])=>!Object.hasOwn(candidateFieldLimits[group],name)||!hasExactKeys(candidate,['value','confidence','sourcePage'])||typeof candidate.value!=='string'||candidate.value.trim()!==candidate.value||candidate.value.length<1||candidate.value.length>candidateFieldLimits[group][name]||typeof candidate.confidence!=='number'||candidate.confidence<0||candidate.confidence>1||!Number.isInteger(candidate.sourcePage)||candidate.sourcePage<1||candidate.sourcePage>10000))throw new TypeError('Los campos candidatos del borrador no son válidos.');
  }
  return value;
}
