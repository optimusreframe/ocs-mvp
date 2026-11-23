import { fail } from './errors.js';

export const ATTACHMENT_QUARANTINE_STATUSES=Object.freeze([
  'quarantine_pending_simulation','scanner_clean_simulated','scanner_rejected_simulated',
  'classification_draft','classification_approved_local','classification_rejected_local','deleted_local',
]);
export const ATTACHMENT_QUARANTINE_FILE_NAMES=Object.freeze([
  'policy-demo.pdf','estimate-demo.pdf','photo-demo.jpg','invoice-demo.pdf','correspondence-demo.pdf','other-demo.pdf',
]);
export const ATTACHMENT_QUARANTINE_CATEGORIES=Object.freeze(['policy_documents','estimates','photos','invoices','correspondence','other']);

const fileNames=new Set(ATTACHMENT_QUARANTINE_FILE_NAMES);
const categories=new Set(ATTACHMENT_QUARANTINE_CATEGORIES);
const mediaTypes=new Set(['application/pdf','image/jpeg','image/png']);

export function validateAttachmentQuarantineMetadata(input={}){
  if(!input||typeof input!=='object'||Array.isArray(input))fail('VALIDATION_ERROR','Attachment metadata is invalid.',422);
  if(!categories.has(input.category))fail('VALIDATION_ERROR','Attachment category is not allowed.',422);
  if(typeof input.fileName!=='string'||!fileNames.has(input.fileName))fail('VALIDATION_ERROR','Attachment filename is not an approved synthetic fixture.',422);
  if(!mediaTypes.has(input.mediaType))fail('VALIDATION_ERROR','Attachment media type is not allowed.',422);
  if(!Number.isSafeInteger(input.sizeBytes)||input.sizeBytes<0||input.sizeBytes>10485760)fail('VALIDATION_ERROR','Attachment size is outside the metadata-only demo limit.',422);
  if(!Number.isSafeInteger(input.policyVersion)||input.policyVersion<1)fail('VALIDATION_ERROR','Attachment policy version is invalid.',422);
  return Object.freeze({category:input.category,fileName:input.fileName,mediaType:input.mediaType,sizeBytes:input.sizeBytes,policyVersion:input.policyVersion});
}

export function createAttachmentQuarantineRecord(input={},context={}){
  const metadata=validateAttachmentQuarantineMetadata(input);
  if(input.policyAccepted!==true||input.externalServices!==false||input.containsFileBytes!==false)fail('VALIDATION_ERROR','Only accepted metadata-only local evaluations can be recorded.',422);
  const {id,agencyId,actorId,now}=context;
  if(![id,agencyId,actorId].every(value=>typeof value==='string'&&value))fail('VALIDATION_ERROR','Attachment quarantine context is invalid.',422);
  const createdAt=new Date(typeof now==='function'?now():now??Date.now()).toISOString();
  return Object.freeze({id,agencyId,...metadata,status:'quarantine_pending_simulation',scannerResult:'not_run',scannerEvidence:'none',classificationDraftStatus:null,version:1,createdBy:actorId,updatedBy:actorId,createdAt,updatedAt:createdAt,terminalAt:null,containsFileBytes:false,externalServices:false});
}

export function transitionAttachmentQuarantineRecord(current={},command={},context={}){
  if(!current||!ATTACHMENT_QUARANTINE_STATUSES.includes(current.status)||!Number.isSafeInteger(current.version)||current.version<1)fail('CONFLICT','Attachment quarantine state is invalid.',409);
  const {actorId,now}=context;
  if(typeof actorId!=='string'||!actorId)fail('VALIDATION_ERROR','Attachment quarantine actor is invalid.',422);
  const at=new Date(typeof now==='function'?now():now??Date.now()).toISOString();
  const next={...current,version:current.version+1,updatedBy:actorId,updatedAt:at};
  if(command.type==='simulate_scan'&&current.status==='quarantine_pending_simulation'&&['clean','rejected'].includes(command.outcome)){
    next.status=command.outcome==='clean'?'scanner_clean_simulated':'scanner_rejected_simulated';
    next.scannerResult=command.outcome;next.scannerEvidence='simulation_only';
    if(command.outcome==='rejected')next.terminalAt=at;
  }else if(command.type==='create_classification_draft'&&current.status==='scanner_clean_simulated'&&current.scannerEvidence==='simulation_only'){
    next.status='classification_draft';next.classificationDraftStatus='pending_human_review';
  }else if(command.type==='review_classification'&&current.status==='classification_draft'&&['approve','reject'].includes(command.decision)){
    next.status=command.decision==='approve'?'classification_approved_local':'classification_rejected_local';
    next.classificationDraftStatus=command.decision==='approve'?'approved_local':'rejected_local';
    next.reviewedBy=actorId;next.reviewedAt=at;
    next.terminalAt=at;
  }else if(command.type==='delete'&&!['deleted_local'].includes(current.status)){
    next.status='deleted_local';next.terminalAt=at;next.deletedBy=actorId;next.deletedAt=at;
  }else fail('CONFLICT','Attachment quarantine transition is not allowed from the current state.',409);
  next.containsFileBytes=false;next.externalServices=false;
  return Object.freeze(next);
}
