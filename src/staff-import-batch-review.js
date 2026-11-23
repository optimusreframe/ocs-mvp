import {clientAssetId as uuid,closedAssetObject as closed} from './staff-client-asset-sdk.js';
import {projectImportBatchSummary} from './staff-import-center-sdk.js';
const integer=(v,min=1,max=2147483647)=>Number.isSafeInteger(v)&&v>=min&&v<=max;
const text=(v,max)=>typeof v==='string'&&v.length<=max;
const bad=()=>{throw Object.assign(Error('Import batch review is incomplete or changed.'),{code:'IMPORT_READ_CHANGED',status:412});};
const date=v=>text(v,10)&&/^\d{4}-\d\d-\d\d$/.test(v)&&Number.isFinite(Date.parse(v+'T00:00:00Z'))&&new Date(v+'T00:00:00Z').toISOString().slice(0,10)===v;
function fields(v){if(!v||typeof v!=='object'||Array.isArray(v)||![Object.prototype,null].includes(Object.getPrototypeOf(v))||Reflect.ownKeys(v).length>50||Reflect.ownKeys(v).some(k=>typeof k!=='string'||!/^[a-z][a-z0-9_]{1,47}$/.test(k)||!(typeof v[k]==='boolean'||typeof v[k]==='number'&&Number.isFinite(v[k])||text(v[k],2000))))bad();return Object.freeze(Object.fromEntries(Object.entries(v)));}
function record(v,keys,bounds){if(!closed(v,keys)||Object.entries(bounds).some(([k,n])=>!text(v[k],n)))bad();return v;}
export function validateImportBatchReviewReference(v){if(!closed(v,['id','source','sourceMode','version','createdBy','itemCount'])||!uuid(v.id)||v.id!==v.id.toLowerCase()||!uuid(v.createdBy)||!['ClaimWizard','Airtable','Google Sheets'].includes(v.source)||!['demo_fixture','csv_upload','provider_sync_review'].includes(v.sourceMode)||!integer(v.version)||!integer(v.itemCount,1,100))bad();return v;}
export function importBatchReviewReference(row){const v=projectImportBatchSummary(row);return Object.freeze(Object.fromEntries(['id','source','sourceMode','version','createdBy','itemCount'].map(k=>[k,v[k]])));}
export function projectImportBatchReview(raw,reference){
 validateImportBatchReviewReference(reference);if(!closed(raw,['id','source','sourceMode','status','version','items','itemCount','createdBy','decidedBy','createdAt','updatedAt','decidedAt']))bad();
 let size;try{size=new TextEncoder().encode(JSON.stringify(raw)).length;}catch{bad();}if(size>2*1024*1024)bad();
 const {items,...summaryRaw}=raw,summary=projectImportBatchSummary(summaryRaw);
 if(['id','source','sourceMode','createdBy','itemCount'].some(k=>summary[k]!==reference[k])||summary.version<reference.version||!Array.isArray(items)||items.length>100||(['draft','pending'].includes(summary.status)?items.length!==summary.itemCount:items.length!==0))bad();
 const projected=items.map(v=>{
  if(!closed(v,['sourceRecordId','sourceVersion','client','clientMatch','clientDecision','property','claim','policyholders','mortgage','fieldVersions'])||!text(v.sourceRecordId,128)||!v.sourceRecordId.length||!(v.sourceVersion===null||text(v.sourceVersion,128))||!['create_new','match_existing','needs_review'].includes(v.clientDecision))bad();
  record(v.client,['displayName','customFields'],{displayName:160});record(v.property,['addressLine1','city','region','postalCode'],{addressLine1:200,city:100,region:2,postalCode:16});record(v.claim,['claimNumber','customerName','lossDate','lossType','region','customFields'],{claimNumber:120,customerName:160,lossDate:10,region:2});if(!date(v.claim.lossDate)||!['','water','mold','wind','hurricane','fire','other'].includes(v.claim.lossType))bad();
  const match=v.clientMatch;if(match!==null&&(!closed(match,['id','version'])||!uuid(match.id)||!integer(match.version))||(v.clientDecision==='match_existing')!==(match!==null))bad();
  if(!Array.isArray(v.policyholders)||v.policyholders.length<1||v.policyholders.length>10||v.policyholders.some(x=>!text(x,200)||!x.length))bad();
  const mortgage=v.mortgage;if(mortgage!==null&&(!closed(mortgage,['lenderName','loanStatus','escrowStatus','lastVerifiedOn'])||!text(mortgage.lenderName,160)||!['active','paid_off','unknown'].includes(mortgage.loanStatus)||!['escrowed','not_escrowed','unknown'].includes(mortgage.escrowStatus)||!(mortgage.lastVerifiedOn===null||date(mortgage.lastVerifiedOn))))bad();
  if(!Array.isArray(v.fieldVersions)||v.fieldVersions.length>100||v.fieldVersions.some(x=>!closed(x,['id','version'])||!uuid(x.id)||!integer(x.version))||new Set(v.fieldVersions.map(x=>x.id.toLowerCase())).size!==v.fieldVersions.length)bad();
  return Object.freeze({...v,client:Object.freeze({...v.client,customFields:fields(v.client.customFields)}),clientMatch:match===null?null:Object.freeze({...match,id:match.id.toLowerCase()}),property:Object.freeze({...v.property}),claim:Object.freeze({...v.claim,customFields:fields(v.claim.customFields)}),policyholders:Object.freeze([...v.policyholders]),mortgage:mortgage===null?null:Object.freeze({...mortgage}),fieldVersions:Object.freeze(v.fieldVersions.map(x=>Object.freeze({...x,id:x.id.toLowerCase()})))});
 });
 if(new Set(projected.map(x=>x.sourceRecordId)).size!==projected.length)bad();
 return Object.freeze({...summary,items:Object.freeze(projected)});
}
