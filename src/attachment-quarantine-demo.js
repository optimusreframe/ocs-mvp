import { INCOMING_ATTACHMENT_CATEGORIES } from './email-attachment-policy.js';
import { SYNTHETIC_ATTACHMENT_FILE_NAMES } from './attachment-quarantine-fixtures.js';

export { SYNTHETIC_ATTACHMENT_FILE_NAMES } from './attachment-quarantine-fixtures.js';

export const ATTACHMENT_QUARANTINE_DEMO_KEY='ocs-demo-attachment-quarantine-v1';
export const ATTACHMENT_QUARANTINE_ANNOTATIONS_KEY='ocs-demo-attachment-quarantine-annotations-v1';
const supportedMediaTypes=new Set(['application/pdf','image/jpeg','image/png','application/zip']);
const syntheticFileNames=new Set(SYNTHETIC_ATTACHMENT_FILE_NAMES);
const allowedInputKeys=new Set(['category','fileName','mediaType','sizeBytes']);
const quarantineAnnotationIdPattern=/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const MAX_QUARANTINE_ANNOTATIONS_TO_RECONCILE=1000;

/** Return a storage adapter that cannot read or write another agency's local demo records. */
export function createAttachmentQuarantineAgencyStorage(storage,agencyId){
  if(!storage||typeof storage.getItem!=='function'||typeof storage.setItem!=='function'||typeof storage.removeItem!=='function'||typeof agencyId!=='string'||!agencyId.trim())throw new TypeError('El almacenamiento de cuarentena requiere una agencia activa.');
  const scopedKey=key=>`${key}:${encodeURIComponent(agencyId.trim())}`;
  return {
    getItem:key=>storage.getItem(scopedKey(key)),
    setItem:(key,value)=>storage.setItem(scopedKey(key),value),
    removeItem:key=>storage.removeItem(scopedKey(key)),
  };
}

function readRecords(storage){
  let raw;
  try{raw=storage.getItem(ATTACHMENT_QUARANTINE_DEMO_KEY)}catch{throw new Error('No se pudo leer la cuarentena demo; se conservaron los datos y no se guardó ningún cambio.')}
  if(raw===null)return [];
  let rows;
  try{rows=JSON.parse(raw)}catch{throw new Error('El almacenamiento de cuarentena demo está dañado; no se sobrescribieron sus datos. Restablece la demo solo si aceptas borrarlos.')}
  if(!Array.isArray(rows)||rows.some(row=>!row||typeof row.id!=='string'||!row.id||typeof row.fileName!=='string'||row.simulationOnly!==true)||new Set(rows.map(row=>row.id)).size!==rows.length){
    throw new Error('La lista de cuarentena demo no coincide con su esquema; no se sobrescribieron sus datos. Restablece la demo solo si aceptas borrarlos.')
  }
  return rows;
}

function readAnnotations(storage){
  let raw;
  try{raw=storage.getItem(ATTACHMENT_QUARANTINE_ANNOTATIONS_KEY)}catch{throw new Error('No se pudieron leer las anotaciones locales; se conservaron los datos y no se guardó ningún cambio.')}
  if(raw===null)return {};
  let rows;
  try{rows=JSON.parse(raw)}catch{throw new Error('El registro local de asociaciones está dañado; no se sobrescribieron sus datos. Restablece la demo solo si aceptas borrarlos.')}
  if(!rows||typeof rows!=='object'||Array.isArray(rows)||Object.values(rows).some(value=>!value||typeof value!=='object'||Array.isArray(value))){
    throw new Error('El registro local de asociaciones no coincide con su esquema; no se sobrescribieron sus datos. Restablece la demo solo si aceptas borrarlos.')
  }
  return rows;
}
function writeAnnotation(id,value,storage){
  if(typeof id!=='string'||!id)throw new TypeError('El registro demo requiere un identificador.');
  const annotations={...readAnnotations(storage),[id]:value};storage.setItem(ATTACHMENT_QUARANTINE_ANNOTATIONS_KEY,JSON.stringify(annotations));return value;
}
export function getAttachmentQuarantineAnnotation(id,storage=globalThis.localStorage){return readAnnotations(storage)[id]??null}

function validateMetadata(metadata){
  if(!metadata||typeof metadata!=='object'||Array.isArray(metadata)||Object.keys(metadata).some(key=>!allowedInputKeys.has(key)))throw new TypeError('Solo se admiten cuatro campos de metadatos ficticios; no se aceptan archivos ni bytes.');
  if(typeof metadata.fileName!=='string'||!syntheticFileNames.has(metadata.fileName))throw new TypeError('Selecciona uno de los nombres de archivo ficticios predefinidos.');
  if(!supportedMediaTypes.has(metadata.mediaType))throw new TypeError('El tipo MIME sintético no está admitido.');
  if(!Object.hasOwn(INCOMING_ATTACHMENT_CATEGORIES,metadata.category))throw new TypeError('Selecciona una categoría sintética permitida.');
  if(!Number.isInteger(metadata.sizeBytes)||metadata.sizeBytes<0)throw new TypeError('El tamaño sintético debe ser un número entero no negativo.');
  return {category:metadata.category,fileName:metadata.fileName,mediaType:metadata.mediaType,sizeBytes:metadata.sizeBytes};
}

function metadataFingerprint(metadata,policyVersion){
  return [String(policyVersion),metadata.category,metadata.fileName.trim().toLocaleLowerCase('en-US'),metadata.mediaType,String(metadata.sizeBytes)].map(value=>encodeURIComponent(value)).join('|');
}

export function listAttachmentQuarantineDemo(storage=globalThis.localStorage){
  return readRecords(storage).sort((left,right)=>String(right.createdAt).localeCompare(String(left.createdAt)));
}

export function listIntakeLinkedAttachmentDemo(intakeDraftId,storage=globalThis.localStorage,scopeKey=''){
  if(typeof intakeDraftId!=='string'||!intakeDraftId)return [];
  const local=listAttachmentQuarantineDemo(storage).filter(row=>row.status==='classification_associated_demo'&&row.classificationDraft?.intakeDraft?.id===intakeDraftId&&(!scopeKey||row.classificationDraft.intakeDraft.scopeKey===scopeKey));
  const annotated=Object.entries(readAnnotations(storage)).flatMap(([id,value])=>value?.intakeDraft?.id===intakeDraftId&&value.intakeScopeKey===scopeKey?[{id,status:'classification_associated_demo',category:value.category,classificationDraft:{intakeDraft:value.intakeDraft},source:'local_annotation'}]:[]);
  return [...local,...annotated.filter(row=>!local.some(item=>item.id===row.id))];
}

export function associateServerAttachmentClassificationDemo(record,intakeDraft,{storage=globalThis.localStorage,scopeKey=intakeDraft?.scopeKey||''}={}){
  const current=getAttachmentQuarantineAnnotation(record?.id,storage)??{};
  if(record?.status!=='classification_approved_local')throw new Error('Aprueba primero la clasificación demo en OCS.');
  if(!intakeDraft||typeof intakeDraft.id!=='string'||!intakeDraft.id||! /^(?:email|phone)-demo-[a-z0-9-]{1,48}$/.test(String(intakeDraft.sourceMessageId||''))||intakeDraft.status!=='pending_classification'||intakeDraft.reviewStatus==='pending_review'||typeof intakeDraft.fields?.displayName!=='string'||!intakeDraft.fields.displayName.trim())throw new Error('Selecciona un borrador local de inbox con fixture sintético pendiente.');
  if(typeof scopeKey!=='string'||!scopeKey||intakeDraft.scopeKey!==scopeKey)throw new Error('El borrador del inbox no pertenece a la agencia activa.');
  return writeAnnotation(record.id,{...current,category:record.category,intakeScopeKey:scopeKey,intakeDraft:{id:intakeDraft.id,sourceMessageId:intakeDraft.sourceMessageId,displayName:intakeDraft.fields.displayName.trim().slice(0,200)},externalServices:false},storage);
}

export function clearServerAttachmentClassificationAssociationDemo(id,{storage=globalThis.localStorage,scopeKey=null}={}){
  const annotations=readAnnotations(storage),current=annotations[id];if(!current?.intakeDraft)throw new Error('No existe una asociación local demo para retirar.');
  if(scopeKey!==null&&current.intakeScopeKey!==scopeKey)throw new Error('La asociación pertenece a otra agencia; actualiza el contexto antes de retirarla.');
  const next={...current};delete next.intakeDraft;annotations[id]=next;storage.setItem(ATTACHMENT_QUARANTINE_ANNOTATIONS_KEY,JSON.stringify(annotations));return next;
}

export function cleanupSoftDeletedAttachmentQuarantineAssociationDemo(record,{storage=globalThis.localStorage}={}){
  if(record?.status!=='deleted_local')return getAttachmentQuarantineAnnotation(record?.id,storage)??null;
  const current=getAttachmentQuarantineAnnotation(record.id,storage);
  if(!current?.intakeDraft)return current;
  return clearServerAttachmentClassificationAssociationDemo(record.id,{storage});
}

export function listAttachmentQuarantineAnnotationIds(storage=globalThis.localStorage){
  const ids=Object.entries(readAnnotations(storage)).filter(([id,value])=>quarantineAnnotationIdPattern.test(id)&&value?.intakeDraft).map(([id])=>id);
  if(ids.length>MAX_QUARANTINE_ANNOTATIONS_TO_RECONCILE)throw new Error('Hay demasiadas anotaciones locales para reconciliar en una sola actualización.');
  return ids;
}

export async function reconcileSoftDeletedAttachmentQuarantineAssociationsDemo({storage=globalThis.localStorage,listDeletedRecords}={}){
  if(typeof listDeletedRecords!=='function')throw new TypeError('La reconciliación requiere el listado tenant-scoped de tombstones.');
  const ids=listAttachmentQuarantineAnnotationIds(storage);let reconciled=0;
  for(let offset=0;offset<ids.length;offset+=100){
    const batch=ids.slice(offset,offset+100),page=await listDeletedRecords(batch);
    if(!page||!Array.isArray(page.items)||page.nextCursor!==null||page.externalServices!==false)throw new Error('La API devolvió una reconciliación de cuarentena inválida.');
    const deleted=new Set(page.items.filter(record=>record?.status==='deleted_local'&&batch.includes(record.id)).map(record=>record.id));
    for(const id of deleted){cleanupSoftDeletedAttachmentQuarantineAssociationDemo({id,status:'deleted_local'},{storage});reconciled++}
  }
  return reconciled;
}

export function beginServerAttachmentClaimDocumentRegistrationDemo(id,category,claimId,{storage=globalThis.localStorage,scopeKey=''}={}){
  if(typeof claimId!=='string'||!/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(claimId))throw new TypeError('Selecciona un claim de la lista autorizada.');
  const current=getAttachmentQuarantineAnnotation(id,storage)??{},existing=current.documentRegistration;
  if(existing?.scopeKey&&existing.scopeKey!==scopeKey)throw new Error('El intento pertenece a otra agencia o sesión; vuelve al contexto que lo inició para reintentar.');
  if(existing&&existing.claimId!==claimId)throw new Error('Esta entrada ya inició una operación para otro claim; conserva el mismo claim para reintentar de forma segura.');
  if(existing?.documentId)return current;
  const registration={claimId,scopeKey,idempotencyKey:existing?.idempotencyKey||`email-attachment-demo-${id}`,status:'pending',documentId:null};
  return writeAnnotation(id,{...current,category,documentRegistration:registration,externalServices:false},storage);
}

export function completeServerAttachmentClaimDocumentRegistrationDemo(id,{claimId,documentId,storage=globalThis.localStorage,scopeKey=''}={}){
  if(typeof documentId!=='string'||!/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(documentId))throw new TypeError('La API no devolvió un identificador de documento válido.');
  const current=getAttachmentQuarantineAnnotation(id,storage)??{},registration=current.documentRegistration;
  if(registration?.status==='registered_metadata_only'&&registration.claimId===claimId&&registration.documentId===documentId&&registration.scopeKey===scopeKey)return current;
  if(registration?.scopeKey!==scopeKey)throw new Error('El contexto de agencia o sesión cambió; la respuesta tardía no se aplicó. Vuelve al contexto que inició el intento.');
  if(registration?.status!=='pending'||registration.claimId!==claimId)throw new Error('La operación ya no coincide con la ficha aprobada; recarga e inténtalo otra vez.');
  return writeAnnotation(id,{...current,documentRegistration:{...registration,status:'registered_metadata_only',documentId},externalServices:false},storage);
}

export function createAttachmentQuarantineDemo({metadata,evaluation,storage=globalThis.localStorage,now=()=>new Date().toISOString(),makeId=()=>globalThis.crypto?.randomUUID?.()||`quarantine-${Date.now()}-${Math.random().toString(36).slice(2,8)}`}){
  const safeMetadata=validateMetadata(metadata);
  if(!evaluation||typeof evaluation!=='object'||typeof evaluation.accepted!=='boolean'||!['accepted','disabled','media_type','category','file_name','extension','size'].includes(evaluation.reason)
    ||(evaluation.accepted&&evaluation.reason!=='accepted')||(!evaluation.accepted&&evaluation.reason==='accepted')
    ||evaluation.metadataOnly!==true||evaluation.externalServices!==false||!Number.isSafeInteger(evaluation.policyVersion)||evaluation.policyVersion<0)throw new TypeError('El resultado de política del servidor no coincide con el contrato de metadatos demo.');
  const current=readRecords(storage);
  const fingerprint=metadataFingerprint(safeMetadata,evaluation.policyVersion);
  const duplicate=current.find(row=>row.metadataFingerprint===fingerprint);
  if(duplicate)return {...duplicate,duplicate:true};
  const timestamp=now();
  const record={
    id:makeId(),...safeMetadata,metadataFingerprint:fingerprint,
    evaluation:{accepted:evaluation.accepted,reason:evaluation.reason,policyVersion:evaluation.policyVersion},
    status:evaluation.accepted?'quarantine_pending_simulation':'rejected_by_policy',
    scannerResult:'not_run',scannerEvidence:'none',classificationDraft:null,
    simulationOnly:true,containsFileBytes:false,createdAt:timestamp,updatedAt:timestamp,
  };
  storage.setItem(ATTACHMENT_QUARANTINE_DEMO_KEY,JSON.stringify([...current,record]));
  return record;
}

export function recordAttachmentScannerSimulation(id,outcome,{storage=globalThis.localStorage,now=()=>new Date().toISOString()}={}){
  if(!['clean','rejected'].includes(outcome))throw new TypeError('El resultado simulado debe ser limpio o rechazado.');
  const rows=readRecords(storage),current=rows.find(row=>row.id===id);
  if(!current)throw new Error('La entrada local de cuarentena ya no existe.');
  if(current.status!=='quarantine_pending_simulation')throw new Error('Solo una entrada aceptada por política puede recibir un resultado de escáner simulado.');
  const updated={...current,status:outcome==='clean'?'scanner_clean_simulated':'scanner_rejected_simulated',scannerResult:outcome,scannerEvidence:'simulation_only',updatedAt:now()};
  storage.setItem(ATTACHMENT_QUARANTINE_DEMO_KEY,JSON.stringify(rows.map(row=>row.id===id?updated:row)));
  return updated;
}

export function createAttachmentClassificationDraft(id,{storage=globalThis.localStorage,now=()=>new Date().toISOString(),makeId=()=>`classify-${Date.now()}-${Math.random().toString(36).slice(2,8)}`}={}){
  const rows=readRecords(storage),current=rows.find(row=>row.id===id);
  if(!current)throw new Error('La entrada local de cuarentena ya no existe.');
  if(current.classificationDraft)return current;
  if(current.status!=='scanner_clean_simulated'||current.scannerEvidence!=='simulation_only')throw new Error('El borrador requiere un resultado limpio simulado y no crea una asociación.');
  const timestamp=now();
  const updated={...current,status:'classification_draft',classificationDraft:{id:makeId(),category:current.category,status:'pending_human_review',clientId:null,claimId:null,externalServices:false},updatedAt:timestamp};
  storage.setItem(ATTACHMENT_QUARANTINE_DEMO_KEY,JSON.stringify(rows.map(row=>row.id===id?updated:row)));
  return updated;
}

export function reviewAttachmentClassificationDraft(id,decision,{storage=globalThis.localStorage,now=()=>new Date().toISOString()}={}){
  if(!['approve','reject'].includes(decision))throw new TypeError('La decisión debe ser aprobar o rechazar.');
  const rows=readRecords(storage),current=rows.find(row=>row.id===id);
  if(!current)throw new Error('La entrada local de cuarentena ya no existe.');
  if(!current.classificationDraft||current.status!=='classification_draft'){
    const completed=current.status==='classification_approved_local'?'approve':current.status==='classification_rejected_local'?'reject':null;
    if(completed===decision)return current;
    throw new Error('La revisión requiere un borrador pendiente; la decisión previa es terminal.');
  }
  const timestamp=now();
  const updated={...current,status:decision==='approve'?'classification_approved_local':'classification_rejected_local',classificationDraft:{...current.classificationDraft,status:decision==='approve'?'approved_local':'rejected_local',reviewedAt:timestamp,externalServices:false},updatedAt:timestamp};
  storage.setItem(ATTACHMENT_QUARANTINE_DEMO_KEY,JSON.stringify(rows.map(row=>row.id===id?updated:row)));
  return updated;
}

export function associateAttachmentClassificationDemo(id,intakeDraft,{storage=globalThis.localStorage,now=()=>new Date().toISOString()}={}){
  const rows=readRecords(storage),current=rows.find(row=>row.id===id);
  if(!current)throw new Error('La entrada local de cuarentena ya no existe.');
  if(current.status==='classification_associated_demo'){
    if(current.classificationDraft.intakeDraft?.id===intakeDraft?.id)return current;
    throw new Error('Retira primero el vínculo local antes de seleccionar otro borrador.');
  }
  if(current.status!=='classification_approved_local'||!current.classificationDraft)throw new Error('Aprueba primero el borrador de clasificación demo.');
  if(!intakeDraft||typeof intakeDraft.id!=='string'||!intakeDraft.id||! /^(?:email|phone)-demo-[a-z0-9-]{1,48}$/.test(String(intakeDraft.sourceMessageId||''))||intakeDraft.status!=='pending_classification'||intakeDraft.reviewStatus==='pending_review'||typeof intakeDraft.fields?.displayName!=='string'||!intakeDraft.fields.displayName.trim())throw new Error('Selecciona un borrador local de inbox con fixture sintético pendiente.');
  const timestamp=now();
  const updated={...current,status:'classification_associated_demo',classificationDraft:{...current.classificationDraft,intakeDraft:{id:intakeDraft.id,sourceMessageId:intakeDraft.sourceMessageId,displayName:intakeDraft.fields.displayName.trim().slice(0,200),scopeKey:intakeDraft.scopeKey||''},associationStatus:'local_demo_only',externalServices:false},updatedAt:timestamp};
  storage.setItem(ATTACHMENT_QUARANTINE_DEMO_KEY,JSON.stringify(rows.map(row=>row.id===id?updated:row)));
  return updated;
}

export function clearAttachmentClassificationAssociationDemo(id,{storage=globalThis.localStorage,now=()=>new Date().toISOString()}={}){
  const rows=readRecords(storage),current=rows.find(row=>row.id===id);
  if(!current)throw new Error('La entrada local de cuarentena ya no existe.');
  if(current.status!=='classification_associated_demo'||!current.classificationDraft?.intakeDraft)throw new Error('No existe una asociación local demo para retirar.');
  const classificationDraft={...current.classificationDraft};delete classificationDraft.intakeDraft;delete classificationDraft.associationStatus;
  const updated={...current,status:'classification_approved_local',classificationDraft,updatedAt:now()};
  storage.setItem(ATTACHMENT_QUARANTINE_DEMO_KEY,JSON.stringify(rows.map(row=>row.id===id?updated:row)));
  return updated;
}

export function beginAttachmentClaimDocumentRegistrationDemo(id,claimId,{storage=globalThis.localStorage,now=()=>new Date().toISOString()}={}){
  if(typeof claimId!=='string'||!/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(claimId))throw new TypeError('Selecciona un claim de la lista autorizada.');
  const rows=readRecords(storage),current=rows.find(row=>row.id===id);
  if(!current)throw new Error('La entrada local de cuarentena ya no existe.');
  if(current.status!=='classification_approved_local')throw new Error('Aprueba primero la clasificación demo.');
  const existing=current.documentRegistration;
  if(existing&&existing.claimId!==claimId)throw new Error('Esta entrada ya inició una operación para otro claim; conserva el mismo claim para reintentar de forma segura.');
  if(existing?.documentId)return current;
  const updated={...current,documentRegistration:{claimId,idempotencyKey:existing?.idempotencyKey||`email-attachment-demo-${id}`,status:'pending',documentId:null,startedAt:existing?.startedAt||now()},updatedAt:now()};
  storage.setItem(ATTACHMENT_QUARANTINE_DEMO_KEY,JSON.stringify(rows.map(row=>row.id===id?updated:row)));
  return updated;
}

export function completeAttachmentClaimDocumentRegistrationDemo(id,{claimId,documentId,storage=globalThis.localStorage,now=()=>new Date().toISOString()}={}){
  if(typeof documentId!=='string'||!/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(documentId))throw new TypeError('La API no devolvió un identificador de documento válido.');
  const rows=readRecords(storage),current=rows.find(row=>row.id===id),registration=current?.documentRegistration;
  if(current?.status==='classification_approved_local'&&registration?.status==='registered_metadata_only'&&registration.claimId===claimId&&registration.documentId===documentId)return current;
  if(!current||current.status!=='classification_approved_local'||registration?.status!=='pending'||registration.claimId!==claimId)throw new Error('La operación ya no coincide con la ficha aprobada; recarga e inténtalo otra vez.');
  if(registration.documentId&&registration.documentId!==documentId)throw new Error('La entrada ya está vinculada a otro documento OCS.');
  const updated={...current,documentRegistration:{...registration,status:'registered_metadata_only',documentId,registeredAt:now()},updatedAt:now()};
  storage.setItem(ATTACHMENT_QUARANTINE_DEMO_KEY,JSON.stringify(rows.map(row=>row.id===id?updated:row)));
  return updated;
}

export function deleteAttachmentQuarantineDemo(id,storage=globalThis.localStorage){
  const rows=readRecords(storage),next=rows.filter(row=>row.id!==id);
  if(next.length===rows.length)return false;
  storage.setItem(ATTACHMENT_QUARANTINE_DEMO_KEY,JSON.stringify(next));
  return true;
}
