import {createDocumentFamilyInventorySnapshot as snapshot}from'./document-family-retention-inventory.js';
import {verifyDocumentFamilyReviewProjection}from'./document-family-review.js';
const obj=properties=>({type:'object',additionalProperties:false,properties,required:Object.keys(properties)}),uuid={type:'string',format:'uuid'},sha={type:'string',pattern:'^[a-f0-9]{64}$'},time={type:'string',format:'date-time'},integer={type:'integer',minimum:0,maximum:9007199254740991};
const nullable=s=>({anyOf:[s,{type:'null'}]}),flags={private:{const:true,type:'boolean'},executionAllowed:{const:false,type:'boolean'},effectAuthorization:{const:false,type:'boolean'},retentionStartApproved:{const:false,type:'boolean'}};
const reviewRequirements={type:'array',maxItems:8,uniqueItems:true,items:{type:'string',enum:['retention_start_approval','metadata_lineage_disposition','durable_authorization_and_receipts','policy_unapproved','active_document_holds','foreign_references','document_not_archived','document_shared']}};
const status={type:'string',enum:['metadata_only','quarantined','available_internal','archived']},visibility={type:'string',enum:['internal','customer']},version={type:'integer',minimum:1,maximum:2147483647},result={type:'string',enum:['accepted_for_planning','rejected']};
const evidenceSnapshot=obj({documentVersion:version,visibilityRevision:version,status,visibility,archiveState:{type:'string',enum:['active','transition_observed','archived_state_observed','unverified']},archiveTransitionObservedAt:nullable(time),knownObjectCount:{type:'integer',minimum:0,maximum:10001},observationCount:{type:'integer',minimum:0,maximum:10000},activeBlobHolds:integer,activeMetadataHolds:integer,foreignCurrentReferences:integer,foreignVersionReferences:integer,foreignExportReferences:integer,policyApproved:{type:'boolean'},policyDraftId:nullable(uuid),policyVersion:nullable(version),policyApprovalId:nullable(uuid),retentionDays:nullable({type:'integer',minimum:1,maximum:36500}),hasLegalBasis:{type:'boolean'}});
const evidence=obj({kind:{type:'string',const:'ocs-document-family-evidence-summary-v1'},id:uuid,agencyId:uuid,documentId:uuid,recordedAt:time,proposalFingerprint:sha,inventoryFingerprint:sha,status:{type:'string',enum:['inspected','no_objects','blocked']},reason:nullable({type:'string',enum:['identity_conflict','unsupported_locator','object_not_matched']}),...flags,objectVersionsAreObservations:{type:'boolean',const:true},inventoryCurrent:{type:'boolean'},reviewRequirements,snapshot:evidenceSnapshot});
const review=obj({kind:{type:'string',const:'ocs-document-family-review-v1'},...flags,id:uuid,agencyId:uuid,documentId:uuid,evidenceId:uuid,proposalFingerprint:sha,requesterActorId:uuid,requesterMembershipId:uuid,requestedAt:time,reviewRequirements,inventoryCurrent:{type:'boolean'},requesterCurrent:{type:'boolean'},state:{type:'string',enum:['requested','accepted_for_planning','rejected']},decision:nullable(obj({id:uuid,reviewerActorId:uuid,reviewerMembershipId:uuid,result,decidedAt:time}))});
const page=items=>obj({items:{type:'array',maxItems:50,items},nextCursor:nullable({type:'string',maxLength:500})});
const intentInput=obj({commandKind:{type:'string',enum:['request','decide']},commandId:uuid,requestId:uuid,evidenceId:uuid,proposalFingerprint:sha,result:nullable(result)});
const intentQuery={...intentInput,required:intentInput.required.filter(k=>k!=='result'),properties:{...intentInput.properties,result}};
const intentOutcome=obj({kind:{type:'string',const:'ocs-document-family-review-intent-v1'},agencyId:uuid,membershipId:uuid,documentId:uuid,...intentInput.properties,state:{type:'string',enum:['unknown','committed','cancelled']},factId:nullable(uuid),cancelledAt:nullable(time),...flags});
export const familyReviewHttpSchemas=Object.freeze({intentInput,intentQuery,intentOutcome,evidence,review,evidencePage:page(evidence),reviewPage:page(review),request:obj({requestId:uuid,evidenceId:uuid,proposalFingerprint:sha}),decision:obj({decisionId:uuid,result}),pageQuery:{type:'object',additionalProperties:false,properties:{limit:{type:'integer',minimum:1,maximum:50,default:25},cursor:{type:'string',maxLength:500}}},documentParams:obj({documentId:uuid}),evidenceParams:obj({documentId:uuid,evidenceId:uuid}),reviewParams:obj({documentId:uuid,requestId:uuid})});
const isUuid=v=>typeof v==='string'&&/^[a-f0-9]{8}-[a-f0-9]{4}-[1-8][a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/i.test(v),isHash=v=>typeof v==='string'&&/^[a-f0-9]{64}$/.test(v),isTime=v=>typeof v==='string'&&Number.isFinite(Date.parse(v));
const closed=(v,schema)=>v&&typeof v==='object'&&!Array.isArray(v)&&Object.keys(v).length===schema.required.length&&Object.keys(v).every(k=>schema.required.includes(k));
const invalid=()=>{throw Object.assign(Error('Family review projection unavailable.'),{code:'DOCUMENT_FAMILY_HTTP_UNAVAILABLE'})};
export function verifyFamilyEvidenceSummary(raw,actor,documentId,evidenceId){
 if(!closed(raw,evidence)||raw.kind!=='ocs-document-family-evidence-summary-v1'||!isUuid(raw.id)||raw.agencyId!==actor.agencyId||raw.documentId!==documentId||(evidenceId!==undefined&&raw.id!==evidenceId)
  ||!isTime(raw.recordedAt)||!isHash(raw.proposalFingerprint)||!isHash(raw.inventoryFingerprint)||raw.private!==true||raw.executionAllowed!==false||raw.effectAuthorization!==false||raw.retentionStartApproved!==false||raw.objectVersionsAreObservations!==true||typeof raw.inventoryCurrent!=='boolean'
  ||!evidence.properties.status.enum.includes(raw.status)||(raw.status==='blocked'?!['identity_conflict','unsupported_locator','object_not_matched'].includes(raw.reason):raw.reason!==null)
  ||!Array.isArray(raw.reviewRequirements)||raw.reviewRequirements.length>8||new Set(raw.reviewRequirements).size!==raw.reviewRequirements.length||raw.reviewRequirements.some(r=>!reviewRequirements.items.enum.includes(r))||!closed(raw.snapshot,evidenceSnapshot))invalid();
 const s=raw.snapshot;
 for(const key of['documentVersion','visibilityRevision','knownObjectCount','observationCount','activeBlobHolds','activeMetadataHolds','foreignCurrentReferences','foreignVersionReferences','foreignExportReferences']){const schema=evidenceSnapshot.properties[key];if(!Number.isSafeInteger(s[key])||s[key]<schema.minimum||s[key]>schema.maximum)invalid()}
 for(const key of['status','visibility','archiveState'])if(!evidenceSnapshot.properties[key].enum.includes(s[key]))invalid();
 if((s.archiveTransitionObservedAt!==null&&!isTime(s.archiveTransitionObservedAt))||typeof s.policyApproved!=='boolean'||typeof s.hasLegalBasis!=='boolean')invalid();
 for(const key of['policyDraftId','policyApprovalId'])if(s[key]!==null&&!isUuid(s[key]))invalid();
 for(const key of['policyVersion','retentionDays']){const schema=evidenceSnapshot.properties[key].anyOf[0];if(s[key]!==null&&(!Number.isSafeInteger(s[key])||s[key]<schema.minimum||s[key]>schema.maximum))invalid()}
 return snapshot(raw).inventory;
}
export function verifyFamilyReviewPage(raw,actor,documentId,kind,limit=25,after=null){
 if(!['evidence','review'].includes(kind)||!raw||Object.keys(raw).sort().join(',')!=='items,nextCursor'||!Array.isArray(raw.items)||raw.items.length>limit||(raw.nextCursor!==null&&(!isUuid(raw.nextCursor)||!raw.items.length||raw.nextCursor!==raw.items.at(-1).id||raw.items.length!==limit)))invalid();
 let last=after;const items=raw.items.map(row=>{if(!row||typeof row!=='object'||Array.isArray(row)||typeof row.id!=='string')invalid();if(last!==null&&row.id<=last)invalid();last=row.id;return kind==='evidence'?verifyFamilyEvidenceSummary(row,actor,documentId):verifyDocumentFamilyReviewProjection(row,actor,{documentId,requestId:row.id},'read')});
 return snapshot({items,nextCursor:raw.nextCursor}).inventory;
}
export function familyReviewHttpError(error,fail){
 const code=error?.code;
 if(code==='42501')throw fail(403,'Current agency administrator authority is required.');
 if(code==='P2216')throw fail(403,'A different active administrator must review these observations.');
 if(code==='23505')throw fail(409,'This review identity belongs to a different request or decision.');
 if(code==='P2219')throw fail(409,'This human review command was cancelled; reconcile its original identity.');
 if(code==='40001')throw fail(409,'The selected evidence or review context changed; refresh before a new action.');
 if(code==='55000')throw fail(409,'Blocked observations cannot be accepted for planning.');
 if(code==='22023'||code==='22P02')throw fail(400,'The family review request is invalid.');
 if(code==='54000')throw fail(409,'This family exceeds the bounded review scope.');
 throw fail(503,'The family review operation is unavailable; reconcile the original identity before retrying.');
}
