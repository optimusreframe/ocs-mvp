import {closedAssetObject as closed} from './staff-client-asset-sdk.js';
import {parseClaimImportCsv,projectClaimImportCsvRows,CLAIM_IMPORT_CSV_MAX_BYTES} from '../packages/ocs-domain/src/import-csv.js';
import {importCustomInput,projectMappedReview} from './staff-import-preview-custom-fields.js';
import {projectBatchMatches,validSourceId} from './staff-import-preview-batches.js';
import {suggestClaimWizardCsvMapping} from './import-csv-mapping.js';
export const importPreviewFields=Object.freeze(['sourceRecordId','sourceVersion','claimNumber','customerName','lossDate','lossType','propertyAddress','propertyCity','propertyRegion','propertyPostalCode','mortgageLenderName','mortgageLoanStatus','mortgageEscrowStatus','mortgageLastVerifiedOn']);
export const importPreviewRequired=Object.freeze(importPreviewFields.filter(k=>!['sourceVersion','mortgageLenderName','mortgageLoanStatus','mortgageEscrowStatus','mortgageLastVerifiedOn'].includes(k)));
export const importPreviewStatuses=Object.freeze(['new_candidate','existing_match','conflict','invalid','already_imported']);
export const importPreviewMaxBytes=CLAIM_IMPORT_CSV_MAX_BYTES;
const text=(v,n=2000)=>typeof v==='string'&&v.length<=n,integer=(v,max=100)=>Number.isSafeInteger(v)&&v>=0&&v<=max,freeze=value=>Object.freeze(value),invalid=()=>{throw Object.assign(Error('CSV preview could not be verified.'),{code:'IMPORT_PREVIEW_INVALID'});};
export function parseStaffImportCsv(value,limits){const parsed=parseClaimImportCsv(value,limits);if(parsed.headers.some(h=>h.length>100))invalid();return freeze({headers:parsed.headers,rows:freeze(parsed.rows.map(row=>freeze({...row}))),mapping:freeze(suggestClaimWizardCsvMapping(parsed.headers))});}
export function importMappingStatus(headers,mapping,customFieldMapping={}){if(!Array.isArray(headers)||!closed(mapping,[],importPreviewFields)||Object.values(mapping).some(h=>!headers.includes(h)))invalid();const selected=[...Object.values(mapping),...Object.values(customFieldMapping).flatMap(Object.values)];return freeze({missing:freeze(importPreviewRequired.filter(k=>!mapping[k])),duplicates:new Set(selected).size!==selected.length});}
export function staffImportPreviewInput(rows,mapping,customFieldMapping,mappedFieldVersions){
 const custom=importCustomInput(customFieldMapping,mappedFieldVersions),columns=[...Object.values(mapping??{}),...Object.values(custom.customFieldMapping??{}).flatMap(Object.values)];
 if(!Array.isArray(rows)||!rows.length||rows.length>100||!closed(mapping,[],importPreviewFields)||Object.values(mapping).some(v=>!text(v,100)||!v)||new Set(columns).size!==columns.length||importPreviewRequired.some(k=>!mapping[k]))invalid();
 if(rows.some(row=>!row||typeof row!=='object'||Array.isArray(row)||Object.keys(row).length>50||Object.entries(row).some(([k,v])=>!text(k,100)||!k||!text(v))))invalid();
 const body=freeze({source:'ClaimWizard',mapping:freeze({...mapping}),...custom,rows:freeze(projectClaimImportCsvRows(rows,mapping,customFieldMapping).map(row=>freeze({...row})))});if(new TextEncoder().encode(JSON.stringify(body)).byteLength>importPreviewMaxBytes)invalid();return body;
}
export function projectStaffImportPreview(value,input){
 if(!closed(value,['source','synthetic','externalServices','rows','counts','importableCount','requiresReview'])||value.source!=='ClaimWizard'||value.synthetic!==false||value.externalServices!==false||!Array.isArray(value.rows)||value.rows.length!==input.rows.length||!closed(value.counts,importPreviewStatuses))invalid();
 const counts=Object.fromEntries(importPreviewStatuses.map(s=>[s,0]));const rows=value.rows.map((row,i)=>{
  if(!closed(row,['rowNumber','sourceRecordId','sourceVersion','status','existingReference','issues','client','property','claim','policyholders','mortgage'])||row.rowNumber!==i+1||!importPreviewStatuses.includes(row.status)||!text(row.sourceRecordId,128)||row.sourceRecordId!==(input.rows[i][input.mapping.sourceRecordId]??'').trim()||row.sourceVersion!==(input.mapping.sourceVersion?(input.rows[i][input.mapping.sourceVersion]??'').trim()||null:null)||!(row.existingReference===null||text(row.existingReference,500))||!Array.isArray(row.issues)||row.issues.length>256||row.issues.some(x=>!text(x,4000)))invalid();
  if(!closed(row.client,['displayName','customFields','customFieldReview'])||!text(row.client.displayName)||!closed(row.claim,['claimNumber','customerName','lossDate','lossType','region','customFields','customFieldReview'])||!['claimNumber','customerName','lossDate','lossType','region'].every(k=>text(row.claim[k]))||!closed(row.property,['addressLine1','city','region','postalCode'])||!Object.values(row.property).every(v=>text(v))||!Array.isArray(row.policyholders)||row.policyholders.length>10||row.policyholders.some(x=>!text(x))||![row.client,row.claim].every(v=>v.customFields&&typeof v.customFields==='object'&&!Array.isArray(v.customFields)&&Object.keys(v.customFields).length<=50&&Array.isArray(v.customFieldReview)&&v.customFieldReview.length<=50)||!(row.mortgage===null||closed(row.mortgage,['lenderName','loanStatus','escrowStatus','lastVerifiedOn'])))invalid();
  counts[row.status]++;return freeze({...projectMappedReview(row,input),rowNumber:row.rowNumber,sourceRecordId:row.sourceRecordId,sourceVersion:row.sourceVersion,status:row.status,existingReference:row.existingReference,issues:freeze([...row.issues]),clientName:row.client.displayName,claimNumber:row.claim.claimNumber,lossDate:row.claim.lossDate,lossType:row.claim.lossType,property:freeze({...row.property}),hasMortgage:row.mortgage!==null});
 });
 if(importPreviewStatuses.some(k=>!integer(value.counts[k])||value.counts[k]!==counts[k])||value.importableCount!==counts.new_candidate||value.requiresReview!==counts.existing_match+counts.conflict+counts.invalid)invalid();
 return freeze({source:'ClaimWizard',origin:'uploaded_csv',externalServices:false,rows:freeze(rows),counts:freeze(counts),importableCount:value.importableCount,requiresReview:value.requiresReview});
}
export function createStaffImportPreviewSdk({preview,reconcile,timeoutMs=15000}={}){
 if(typeof preview!=='function'||!Number.isInteger(timeoutMs)||timeoutMs<1||timeoutMs>30000)throw TypeError('A bounded Staff preview transport is required.');
 async function request(operation,signal){
  if(signal?.aborted)throw Object.assign(Error('Preview cancelled.'),{name:'AbortError'});
  const cycle=new AbortController();
  let rejectAbort;
  const interrupted=new Promise((_,reject)=>rejectAbort=reject);
  const cancel=()=>{cycle.abort();rejectAbort(Object.assign(Error('Preview cancelled or timed out.'),{name:'AbortError'}));};
  signal?.addEventListener('abort',cancel,{once:true});
  const timer=setTimeout(cancel,timeoutMs);
  try{return await Promise.race([Promise.resolve().then(()=>{cycle.signal.throwIfAborted();return operation(cycle.signal);}),interrupted]);}
  finally{clearTimeout(timer);signal?.removeEventListener('abort',cancel);}
 }
 return freeze({
  async preview({rows,mapping,customFieldMapping,mappedFieldVersions,signal}={}){
   const input=staffImportPreviewInput(rows,mapping,customFieldMapping,mappedFieldVersions);
   return projectStaffImportPreview(await request(s=>preview(input,s),signal),input);
  },
  async reconcile(sourceRecordIds,signal){
   if(!Array.isArray(sourceRecordIds)||sourceRecordIds.length>100||!sourceRecordIds.every(validSourceId)||new Set(sourceRecordIds).size!==sourceRecordIds.length)invalid();
   if(!sourceRecordIds.length)return freeze([]);
   const ids=freeze([...sourceRecordIds]);
   const response=await request(s=>reconcile({source:'ClaimWizard',sourceRecordIds:ids},s),signal);
   return projectBatchMatches(response,ids);
  }
 });
}
