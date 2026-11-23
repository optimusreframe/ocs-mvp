/** Human discovery projections only. Never expose private object descriptors or turn references into authority. */
import {copyDocumentFamilyDispositionInput as copy}from'./document-family-disposition-plan.js';
import {createDocumentFamilyInventorySnapshot as snapshot}from'./document-family-retention-inventory.js';
import {verifyDocumentFamilyConsentRecord}from'./document-family-consent.js';
import {familyConsentHttpSchemas}from'./document-family-consent-http.js';
const obj=p=>({type:'object',additionalProperties:false,properties:p,required:Object.keys(p)}),uuid={type:'string',format:'uuid'},sha={type:'string',pattern:'^[a-f0-9]{64}$'},no={type:'boolean',const:false};
export const FAMILY_PLAN_BLOCKERS=Object.freeze(['review_not_accepted','review_stale','proposal_blocked','blob_policy_unapproved','document_not_archived','document_shared','active_holds','foreign_references','legacy_operation_pending','catalog_drift','inventory_catalog_mismatch']);
export const FAMILY_PLAN_READINESS_ISSUES=Object.freeze(['plan_stale','plan_blocked','blob_policy_unapproved','metadata_policy_unapproved','archive_transition_unverified','content_after_terminal','consent_terms_unavailable']);
const flags={private:{type:'boolean',const:true},executionAllowed:no,effectAuthorization:no,durableAuthorization:no,retentionStartApproved:no,metadataErasureAllowed:no},selectors=obj({planId:uuid,terminalFactId:uuid,blobPolicyApprovalId:uuid,metadataPolicyApprovalId:uuid});
const summary=obj({kind:{type:'string',const:'ocs-document-family-plan-summary-v1'},...flags,retentionClock:{type:'string',const:'unverified'},id:uuid,agencyId:uuid,documentId:uuid,recordedAt:{type:'string',format:'date-time'},planFingerprint:sha,evidenceId:uuid,reviewId:uuid,planningStatus:{type:'string',enum:['eligible_for_review','blocked']},blockers:{type:'array',maxItems:FAMILY_PLAN_BLOCKERS.length,uniqueItems:true,items:{type:'string',enum:FAMILY_PLAN_BLOCKERS}},knownObjectCount:{type:'integer',minimum:0,maximum:10001},observationCount:{type:'integer',minimum:0,maximum:10000},planCurrent:{type:'boolean'},previewState:{type:'string',enum:['stale_plan','current_plan_without_consent_terms','current_preview_available']},readinessIssues:{type:'array',maxItems:FAMILY_PLAN_READINESS_ISSUES.length,uniqueItems:true,items:{type:'string',enum:FAMILY_PLAN_READINESS_ISSUES}},consentPreviewAvailable:{type:'boolean'},consentSelectors:{anyOf:[selectors,{type:'null'}]}});
const page=items=>obj({items:{type:'array',maxItems:50,items},nextCursor:{anyOf:[{type:'string',minLength:1,maxLength:500},{type:'null'}]}});
export const familyDiscoveryHttpSchemas=Object.freeze({documentParams:obj({documentId:uuid}),planParams:obj({documentId:uuid,planId:uuid}),pageQuery:{type:'object',additionalProperties:false,properties:{limit:{type:'integer',minimum:1,maximum:50,default:25},cursor:{type:'string',minLength:1,maxLength:500}},required:[]},summary,planPage:page(summary),consentPage:page(familyConsentHttpSchemas.record)});
const uuidPattern=/^[a-f0-9]{8}-[a-f0-9]{4}-[1-8][a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/,hash=/^[a-f0-9]{64}$/;
const bad=()=>{throw Object.assign(Error('Document family discovery is unavailable.'),{code:'DOCUMENT_FAMILY_DISCOVERY_INVALID'})};
const exact=(v,keys)=>{if(!v||Array.isArray(v)||Object.keys(v).length!==keys.length||Object.keys(v).some(k=>!keys.includes(k)))bad()};
const codes=(v,allowed)=>{if(!Array.isArray(v)||v.length>allowed.length||new Set(v).size!==v.length||v.some(x=>!allowed.includes(x)))bad()};
export function verifyFamilyPlanSummary(raw,actor,documentId,planId=null){
 const v=copy(raw);exact(v,Object.keys(summary.properties));
 if(v.kind!=='ocs-document-family-plan-summary-v1'||v.agencyId!==actor.agencyId||v.documentId!==documentId||planId!==null&&v.id!==planId||!['id','agencyId','documentId','evidenceId','reviewId'].every(k=>typeof v[k]==='string'&&uuidPattern.test(v[k]))||typeof v.planFingerprint!=='string'||!hash.test(v.planFingerprint)||Object.keys(flags).some(k=>v[k]!== (k==='private'))||v.retentionClock!=='unverified')bad();
 if(typeof v.recordedAt!=='string'||!/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{6}Z$/.test(v.recordedAt)||!Number.isFinite(Date.parse(v.recordedAt))||new Date(Date.parse(v.recordedAt)).toISOString().slice(0,19)!==v.recordedAt.slice(0,19))bad();
 if(!['eligible_for_review','blocked'].includes(v.planningStatus)||typeof v.planCurrent!=='boolean'||typeof v.consentPreviewAvailable!=='boolean'||!Number.isSafeInteger(v.knownObjectCount)||v.knownObjectCount<0||v.knownObjectCount>10001||!Number.isSafeInteger(v.observationCount)||v.observationCount<0||v.observationCount>10000)bad();
 codes(v.blockers,FAMILY_PLAN_BLOCKERS);codes(v.readinessIssues,FAMILY_PLAN_READINESS_ISSUES);
 if((v.planningStatus==='blocked')!==(v.blockers.length>0)||v.readinessIssues.includes('plan_stale')===v.planCurrent||v.readinessIssues.includes('plan_blocked')!==(v.planCurrent&&v.planningStatus==='blocked'))bad();
 const available=v.consentSelectors!==null;
 if(v.consentPreviewAvailable!==available||(v.readinessIssues.length===0)!==available||v.previewState!==(!v.planCurrent?'stale_plan':available?'current_preview_available':'current_plan_without_consent_terms')||available&&(!v.planCurrent||v.planningStatus!=='eligible_for_review'))bad();
 if(available){exact(v.consentSelectors,Object.keys(selectors.properties));if(v.consentSelectors.planId!==v.id||Object.values(v.consentSelectors).some(x=>typeof x!=='string'||!uuidPattern.test(x)))bad()}
 return snapshot(v).inventory;
}
export function verifyFamilyDiscoveryPage(raw,actor,documentId,kind,limit,after=null){
 const v=copy(raw);exact(v,['items','nextCursor']);if(!['plans','consents'].includes(kind)||!Number.isSafeInteger(limit)||limit<1||limit>50||!Array.isArray(v.items)||v.items.length>limit||v.nextCursor!==null&&(typeof v.nextCursor!=='string'||!uuidPattern.test(v.nextCursor)))bad();
 let last=after;const items=v.items.map(item=>{if(!item||typeof item.id!=='string'||!uuidPattern.test(item.id)||last!==null&&item.id<=last)bad();last=item.id;return kind==='plans'?verifyFamilyPlanSummary(item,actor,documentId):verifyDocumentFamilyConsentRecord(item,actor,{documentId,requestId:item.id},'read')});
 if(v.nextCursor!==null&&(items.length!==limit||!items.length||v.nextCursor!==last))bad();
 return snapshot({items,nextCursor:v.nextCursor}).inventory;
}
