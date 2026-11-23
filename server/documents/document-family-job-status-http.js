/** Human status observations only. No worker journal, effect capability or storage receipt is serialized. */
import {copyDocumentFamilyDispositionInput as copy} from './document-family-disposition-plan.js';
import {createDocumentFamilyInventorySnapshot as snapshot} from './document-family-retention-inventory.js';
const obj=p=>({type:'object',additionalProperties:false,properties:p,required:Object.keys(p)}),uuid={type:'string',format:'uuid'},no={type:'boolean',const:false};
export const FAMILY_JOB_STATES=Object.freeze(['reserved','leased','cancelled','execution_pending','reconciliation_required','coverage_pending','known_receipts_complete','review_required']);
const countKeys=['missing_intent','prepared','attempt_started','ambiguous','receipt_observed','identity_mismatch'],count={type:'integer',minimum:0,maximum:10001};
const record=obj({kind:{type:'string',const:'ocs-document-family-job-status-v1'},private:{type:'boolean',const:true},executionAllowed:no,effectAuthorization:no,metadataErasureAllowed:no,physicalDeletionVerified:no,id:uuid,agencyId:uuid,documentId:uuid,consentRequestId:uuid,planId:uuid,recordedAt:{type:'string',format:'date-time'},reservationState:{type:'string',enum:['reserved','leased','consumed','cancelled']},state:{type:'string',enum:FAMILY_JOB_STATES},scope:{type:'string',const:'approved_observed_objects'},metadataDisposition:{type:'string',const:'preserve_existing_lineage'},knownObjectCount:{anyOf:[count,{type:'null'}]},counts:{anyOf:[obj(Object.fromEntries(countKeys.map(k=>[k,count]))),{type:'null'}]},completionRecorded:{type:'boolean'}});
export const familyJobStatusHttpSchemas=Object.freeze({record,page:obj({items:{type:'array',maxItems:50,items:record},nextCursor:{anyOf:[{type:'string',minLength:1,maxLength:500},{type:'null'}]}})});
const uid=/^[a-f0-9]{8}-[a-f0-9]{4}-[1-8][a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/;
const bad=()=>{throw Object.assign(Error('Document family job status is unavailable.'),{code:'DOCUMENT_FAMILY_JOB_STATUS_INVALID'});};
const exact=(v,keys)=>{if(!v||typeof v!=='object'||Array.isArray(v)||Object.keys(v).length!==keys.length||Object.keys(v).some(k=>!keys.includes(k)))bad();};
export function verifyFamilyJobStatus(raw,actor,documentId){
 const v=copy(raw);exact(v,Object.keys(record.properties));if(v.kind!=='ocs-document-family-job-status-v1'||v.private!==true||['executionAllowed','effectAuthorization','metadataErasureAllowed','physicalDeletionVerified'].some(k=>v[k]!==false)||v.agencyId!==actor.agencyId||v.documentId!==documentId)bad();
 for(const k of['id','agencyId','documentId','consentRequestId','planId'])if(typeof v[k]!=='string'||!uid.test(v[k]))bad();
 if(typeof v.recordedAt!=='string'||!/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{6}Z$/.test(v.recordedAt)||v.recordedAt.startsWith('0000')||!Number.isFinite(Date.parse(v.recordedAt))||new Date(Date.parse(v.recordedAt)).toISOString()!==v.recordedAt.slice(0,23)+'Z'||!FAMILY_JOB_STATES.includes(v.state)||!['reserved','leased','consumed','cancelled'].includes(v.reservationState)||v.scope!=='approved_observed_objects'||v.metadataDisposition!=='preserve_existing_lineage'||typeof v.completionRecorded!=='boolean')bad();
 if(v.reservationState!=='consumed'){if(v.state!==v.reservationState||v.knownObjectCount!==null||v.counts!==null||v.completionRecorded)bad();}
 else{
  if(!Number.isSafeInteger(v.knownObjectCount)||v.knownObjectCount<0||v.knownObjectCount>10001)bad();exact(v.counts,countKeys);if(countKeys.some(k=>!Number.isSafeInteger(v.counts[k])||v.counts[k]<0||v.counts[k]>10001)||countKeys.reduce((n,k)=>n+v.counts[k],0)!==v.knownObjectCount)bad();
  if(v.state==='review_required')return snapshot(v).inventory;
  const complete=v.counts.receipt_observed===v.knownObjectCount;if(v.counts.identity_mismatch||v.state!==(v.completionRecorded?'known_receipts_complete':complete?'coverage_pending':v.counts.attempt_started+v.counts.ambiguous>0?'reconciliation_required':'execution_pending')||v.completionRecorded&&!complete)bad();
 }
 return snapshot(v).inventory;
}
export function verifyFamilyJobStatusPage(raw,actor,documentId,limit,after=null){
 const v=copy(raw);exact(v,['items','nextCursor']);if(!Number.isSafeInteger(limit)||limit<1||limit>50||!Array.isArray(v.items)||v.items.length>limit||v.nextCursor!==null&&(typeof v.nextCursor!=='string'||!uid.test(v.nextCursor)))bad();let last=after;
 const items=v.items.map(row=>{const r=verifyFamilyJobStatus(row,actor,documentId);if(last!==null&&r.id<=last)bad();last=r.id;return r;});if(v.nextCursor!==null&&(items.length!==limit||v.nextCursor!==last))bad();return snapshot({items,nextCursor:v.nextCursor}).inventory;
}
