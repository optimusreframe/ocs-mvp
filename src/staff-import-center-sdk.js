import {absenceReader} from './staff-import-claimwizard-absences.js';
import {claimWizardExceptionMethods} from './staff-import-claimwizard-exception-sdk.js';
import {claimWizardResolutionMethods} from './staff-import-claimwizard-resolution-sdk.js';
import {claimWizardImportReads} from './staff-import-claimwizard-sdk.js';
import {projectImportBatchReview,validateImportBatchReviewReference} from './staff-import-batch-review.js';
import {clientAssetId as uuid,closedAssetObject as closed} from './staff-client-asset-sdk.js';
export const staffImportSources=Object.freeze(['ClaimWizard','Airtable','Google Sheets']);
export const staffImportStatuses=Object.freeze(['draft','pending','applied','rejected','cancelled','reversed']);
const modes=['demo_fixture','csv_upload','provider_sync_review'];
const text=(v,n,empty=false)=>typeof v==='string'&&v.length<=n&&(empty||v.length>0);
const integer=(v,min=0,max=2147483647)=>Number.isSafeInteger(v)&&v>=min&&v<=max;
const stamp=v=>text(v,40)&&/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(?:\.\d{1,6})?(?:Z|[+-]\d\d:\d\d)$/.test(v)&&Number.isFinite(Date.parse(v))&&new Date(v.slice(0,10)+'T00:00:00Z').toISOString().slice(0,10)===v.slice(0,10);
const cursor=v=>v===null||text(v,500);
export function staffImportFilters(mode,value={}){
 const fields=mode==='batches'?['source','status']:mode==='records'?['source','q','sort','batchId']:null;
 if(!fields||!closed(value,[],fields))throw TypeError('Invalid import read filters.');
 const source=value.source??'';if(!['',...staffImportSources].includes(source))throw TypeError('Invalid declared import source.');
 if(mode==='batches'){const status=value.status??'';if(!['',...staffImportStatuses].includes(status))throw TypeError('Invalid import batch status.');return Object.freeze({source,status});}
 const q=value.q??'',sort=value.sort??'newest',batchId=value.batchId??null;
 if(!text(q,100,true)||!['newest','oldest'].includes(sort)||!(batchId===null||uuid(batchId)))throw TypeError('Invalid import lineage filters.');
 return Object.freeze({source,q:q.trim(),sort,batchId:batchId===null?null:batchId.toLowerCase()});
}
const summaryFields=['id','source','sourceMode','status','version','itemCount','createdBy','decidedBy','createdAt','updatedAt','decidedAt'];
export function projectImportBatchSummary(v){
 if(!closed(v,summaryFields)||!uuid(v.id)||!staffImportSources.includes(v.source)||!modes.includes(v.sourceMode)||!staffImportStatuses.includes(v.status)||!integer(v.version,1)||!integer(v.itemCount,1,100)||!uuid(v.createdBy)||!(v.decidedBy===null||uuid(v.decidedBy))||!stamp(v.createdAt)||!stamp(v.updatedAt)||!(v.decidedAt===null||stamp(v.decidedAt)))throw Error('Invalid minimized import batch summary.');
 return Object.freeze({...v,id:v.id.toLowerCase(),createdBy:v.createdBy.toLowerCase(),decidedBy:v.decidedBy?.toLowerCase()??null});
}
export function projectImportLineageRecord(v){
 if(!closed(v,['batchId','source','sourceRecordId','sourceVersion','claimId','claimNumber','claimStatus','clientName','importedAt','approvedAt','reversed'])||!uuid(v.batchId)||!staffImportSources.includes(v.source)||!text(v.sourceRecordId,128)||!(v.sourceVersion===null||text(v.sourceVersion,128,true))||!(v.claimId===null||uuid(v.claimId))||!text(v.claimNumber,200,true)||!text(v.claimStatus,80,true)||!text(v.clientName,200,true)||!stamp(v.importedAt)||!stamp(v.approvedAt)||typeof v.reversed!=='boolean')throw Error('Invalid scoped import lineage record.');
 return Object.freeze({...v,batchId:v.batchId.toLowerCase(),claimId:v.claimId?.toLowerCase()??null});
}
export const importReadIdentity=(mode,row)=>mode==='batches'?row.id:JSON.stringify([row.batchId,row.source,row.sourceRecordId]);
export function projectImportReadPage(v,mode,filters,limit=25){
 const f=staffImportFilters(mode,filters);
 if(!integer(limit,1,100)||!closed(v,['items','nextCursor'])||!Array.isArray(v.items)||v.items.length>limit||!cursor(v.nextCursor)||v.nextCursor!==null&&v.items.length===0)throw Error('Invalid bounded import page.');
 const items=v.items.map(mode==='batches'?projectImportBatchSummary:projectImportLineageRecord);
 if(items.some(row=>f.source&&row.source!==f.source||mode==='batches'&&f.status&&row.status!==f.status||mode==='records'&&f.batchId&&row.batchId!==f.batchId)||new Set(items.map(row=>importReadIdentity(mode,row))).size!==items.length)throw Error('Import response belongs to another scope or repeats an identity.');
 return Object.freeze({items:Object.freeze(items),nextCursor:v.nextCursor});
}
function blockers(value){if(!Array.isArray(value)||value.length>1000||value.some(x=>!text(x,1000,true)))throw Error('Invalid import eligibility blockers.');return Object.freeze([...value]);}
export function projectImportReversalPreview(v,batchId,version){
 if(!closed(v,['batchId','version','status','itemCount','canReverse','cancelledApprovalCount','items','blockers'])||!uuid(v.batchId)||v.batchId.toLowerCase()!==batchId||!integer(v.version,1)||v.version!==version||v.status!=='applied'||!integer(v.itemCount,1,100)||typeof v.canReverse!=='boolean'||!integer(v.cancelledApprovalCount,0,Number.MAX_SAFE_INTEGER)||!Array.isArray(v.items)||v.items.length>v.itemCount)throw Object.assign(Error('The reviewed import batch or its eligibility changed.'),{status:412});
 const all=blockers(v.blockers),items=v.items.map(row=>{if(!closed(row,['sourceRecordId','clientCreated','propertyCreated','createdMortgage','createdPolicyholderCount','cancelledApprovalCount','eligible','blockers'])||!text(row.sourceRecordId,128)||!['clientCreated','propertyCreated','createdMortgage','eligible'].every(k=>typeof row[k]==='boolean')||!integer(row.createdPolicyholderCount,0,10)||!integer(row.cancelledApprovalCount,0,Number.MAX_SAFE_INTEGER))throw Error('Invalid import reversal eligibility record.');return Object.freeze({...row,blockers:blockers(row.blockers)});});
 if(new Set(items.map(x=>x.sourceRecordId)).size!==items.length||v.canReverse&&(items.length!==v.itemCount||all.length||items.some(x=>!x.eligible||x.blockers.length)))throw Error('Incomplete or inconsistent import reversal eligibility.');
 return Object.freeze({...v,batchId,items:Object.freeze(items),blockers:all});
}
export function createStaffImportCenterSdk({read,restartGeneration,previewProposal,writeResolution,writeException,writeCorrection,timeoutMs=15000}={}){
 if(typeof read!=='function'||!integer(timeoutMs,1,30000))throw TypeError('A bounded authenticated import reader is required.');
 async function request(fn,signal){
  if(signal!==undefined&&(!signal||typeof signal.aborted!=='boolean'||typeof signal.addEventListener!=='function'||typeof signal.removeEventListener!=='function'))throw TypeError('Invalid import cancellation signal.');
  const abort=new AbortController(),cancel=()=>abort.abort(),failure=()=>Object.assign(Error('Import read cancelled or timed out.'),{name:'AbortError'});let rejectAbort;const interrupted=new Promise((_,reject)=>{rejectAbort=reject;}),onAbort=()=>rejectAbort(failure());abort.signal.addEventListener('abort',onAbort,{once:true});if(signal?.aborted)cancel();else signal?.addEventListener('abort',cancel,{once:true});const timer=setTimeout(cancel,timeoutMs);
  try{return await Promise.race([Promise.resolve().then(()=>{if(abort.signal.aborted)throw failure();return fn(abort.signal);}).then(value=>{if(abort.signal.aborted)throw failure();return value;}),interrupted]);}finally{clearTimeout(timer);signal?.removeEventListener('abort',cancel);abort.signal.removeEventListener('abort',onAbort);}
 }
 async function list(mode,input={}){
  const allowed=mode==='batches'?['source','status','cursor','limit','signal']:['source','q','sort','batchId','cursor','limit','signal'];if(!closed(input,[],allowed))throw TypeError('Invalid import page request.');
  const{cursor:after=null,limit=25,signal,...raw}=input,f=staffImportFilters(mode,raw);if(!cursor(after)||!integer(limit,1,100))throw TypeError('Invalid import page cursor or limit.');const query=new URLSearchParams({limit:String(limit),...(f.source?{source:f.source}:{}),...(mode==='batches'?(f.status?{status:f.status}:{}):{sort:f.sort,...(f.q?{q:f.q}:{}),...(f.batchId?{batchId:f.batchId}:{})}),...(after?{cursor:after}:{})});
  return request(async active=>projectImportReadPage(await read('/v1/import-center/'+(mode==='batches'?'batch-summaries':'lineage')+'?'+query,active),mode,f,limit),signal);
 }
 return Object.freeze({readClaimWizardAbsences:absenceReader({read,request}),...claimWizardExceptionMethods({read,writeException,request}),...claimWizardResolutionMethods({read,writeResolution,writeCorrection,request}),...claimWizardImportReads({read,request,previewProposal,restartGeneration}),async reviewBatch(input){if(!closed(input,['reference'],['signal']))throw TypeError('An owned reviewed batch is required.');const ref=Object.freeze({...validateImportBatchReviewReference(input.reference)});return request(async active=>projectImportBatchReview(await read('/v1/import-center/batches/'+ref.id.toLowerCase(),active),ref),input.signal);},listBatches:input=>list('batches',input),listRecords:input=>list('records',input),async reversalPreview(input){if(!closed(input,['batchId','version'],['signal'])||!uuid(input.batchId)||!integer(input.version,1))throw TypeError('An exact reviewed import batch is required.');const id=input.batchId.toLowerCase(),version=input.version;return request(async active=>projectImportReversalPreview(await read('/v1/import-center/batches/'+id+'/reversal-preview',active),id,version),input.signal);}});
}
