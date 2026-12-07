import {clientAssetId as uuid} from './staff-client-asset-sdk.js';
import {parseStaffImportCsv,importMappingStatus,importPreviewFields,staffImportPreviewInput} from './staff-import-preview-sdk.js';
import {readImportFields,selectedImportFields,verifyImportFields} from './staff-import-preview-custom-fields.js';
import {planCsvBatches,CLAIM_WIZARD_CSV_FILE_MAX_BYTES,CLAIM_WIZARD_CSV_FILE_MAX_ROWS} from './import-csv-batches.js';
import {countFileIdentities,reviewFileBatch,validSourceId} from './staff-import-preview-batches.js';
const required=['agency.access.manage','clients.read','claims.read'];
export function createStaffImportPreviewController({client,getContext,isActive=()=>true,onChange=()=>{},onAuthError=()=>{},timeoutMs=15000}={}){
 if(typeof client?.importPreview!=='function'||typeof client?.readCapabilitiesSnapshot!=='function'||typeof getContext!=='function'||!Number.isInteger(timeoutMs)||timeoutMs<1||timeoutMs>30000)throw TypeError('A bounded current Staff import preview is required.');
 const auth=getContext(),agency=auth?.selectedAgency,identity={agencyId:agency?.agencyId,membershipId:agency?.membershipId,role:agency?.role},sdk=client.importPreview();if(!uuid(identity.agencyId)||!uuid(identity.membershipId))throw TypeError('An exact Staff membership is required.');
 let alive=true,epoch=0,expired=0,abort=null,busy=false,phase='empty',error='',headers=Object.freeze([]),rows=Object.freeze([]),mapping=Object.freeze({}),result=null,definitions=null,customMapping=Object.freeze({});
 let batches=Object.freeze([]),batchIndex=0,identities=null;
 function replan(){
  batchIndex=0;identities=null;result=null;error='';
  try{batches=planCsvBatches(rows,mapping,customMapping);}
  catch(e){if(e.code!=='INVALID_IMPORT_CSV')throw e;batches=Object.freeze([]);error='rowTooLarge';}
 }
 function erase(){batches=Object.freeze([]);batchIndex=0;identities=null;definitions=null;customMapping=Object.freeze({});headers=Object.freeze([]);rows=Object.freeze([]);mapping=Object.freeze({});result=null;}
 function current(){if(alive&&(!isActive()||getContext()!==auth||auth.mode!=='workspace-unavailable'||auth.selectedAgency!==agency||Object.entries(identity).some(([k,v])=>agency[k]!==v))){alive=false;epoch++;abort?.abort();busy=false;erase();phase='unavailable';}return alive;}
 const active=t=>current()&&epoch===t&&expired!==t,owned=t=>current()&&epoch===t,emit=()=>{if(current())onChange();};
 async function permission(t){const caps=await client.readCapabilitiesSnapshot();if(!active(t))return false;if(caps?.role!==identity.role||!required.every(k=>caps?.capabilities?.includes(k)))throw Object.assign(Error('Current preview access is unavailable.'),{status:caps?.role!==identity.role?401:403});return true;}
 async function run(fn){if(!current())return false;const t=++epoch;abort?.abort();abort=new AbortController();const cycle=abort;busy=true;error='';let rejectAbort;const interrupted=new Promise((_,reject)=>rejectAbort=reject),cancel=()=>rejectAbort(Object.assign(Error('Preview cycle cancelled.'),{name:'AbortError'}));cycle.signal.addEventListener('abort',cancel,{once:true});const timer=setTimeout(()=>{expired=t;cycle.abort();},timeoutMs);emit();try{return await Promise.race([Promise.resolve().then(()=>active(t)?fn(t,cycle.signal):false),interrupted]);}catch(e){if(owned(t)){const denied=[401,403].includes(e?.status);erase();phase='error';error=denied?'denied':e?.status===412?'fieldsChanged':e?.code==='INVALID_IMPORT_CSV'||e?.code==='IMPORT_PREVIEW_INVALID'?'invalidFile':'readError';if(e?.status===401)try{void Promise.resolve(onAuthError(e)).catch(()=>{});}catch{}}return false;}finally{clearTimeout(timer);cycle.signal.removeEventListener('abort',cancel);if(owned(t)){busy=false;emit();}}}
 function input(){const custom=Object.keys(customMapping).length>0;return staffImportPreviewInput(rows.slice(batches[batchIndex].start,batches[batchIndex].end),mapping,custom?customMapping:undefined,custom?selectedImportFields(definitions,customMapping):undefined);}
 const clear=(next='empty')=>{if(!current())return;epoch++;abort?.abort();busy=false;erase();phase=next;error='';emit();};
 return Object.freeze({current,get state(){if(!current())return{available:false,busy:false,phase:'unavailable',error:'contextChanged',headers:[],mapping:{},rowCount:0,result:null,missing:[],duplicates:false};const status=importMappingStatus(headers,mapping,customMapping);return{available:true,busy,phase,error,headers,mapping,definitions,customMapping,rowCount:rows.length,batches,batchIndex,result,...status};},
  selectFile(file){if(!current())return Promise.resolve(false);erase();phase='reading';return run(async t=>{if(!await permission(t))return false;if(!file||!Number.isSafeInteger(file.size)||file.size<1||file.size>CLAIM_WIZARD_CSV_FILE_MAX_BYTES||typeof file.text!=='function')throw Object.assign(Error('Invalid CSV file.'),{code:'INVALID_IMPORT_CSV'});const value=await file.text();if(!active(t))return false;const parsed=parseStaffImportCsv(value,{maxBytes:CLAIM_WIZARD_CSV_FILE_MAX_BYTES,maxRows:CLAIM_WIZARD_CSV_FILE_MAX_ROWS});if(!await permission(t))return false;headers=parsed.headers;rows=parsed.rows;mapping=parsed.mapping;replan();phase='mapped';return true;});},
  loadFields(){if(!current()||busy||!rows.length)return Promise.resolve(false);return run(async t=>{
   if(!await permission(t))return false;
   const fresh=await readImportFields(client);
   if(!active(t)||!await permission(t))return false;
   definitions=fresh;customMapping=Object.freeze({});replan();phase='mapped';return true;
  });},
  editCustomMapping(field,column){
   if(!current()||busy||!definitions?.includes(field)||!(column===''||headers.includes(column)))return false;
   const next={...customMapping},fields={...next[field.entityType]};
   if(column==='')delete fields[field.fieldKey];else fields[field.fieldKey]=column;
   if(Object.keys(fields).length)next[field.entityType]=Object.freeze(fields);else delete next[field.entityType];
   customMapping=Object.freeze(next);replan();phase='mapped';emit();return true;
  },
  editMapping(target,column){if(!current()||busy||!rows.length||!importPreviewFields.includes(target)||!(column===''||headers.includes(column)))return false;const next={...mapping};if(column==='')delete next[target];else next[target]=column;mapping=Object.freeze(next);replan();phase='mapped';emit();return true;},
  selectBatch(index){
   if(!current()||busy||!Number.isSafeInteger(index)||index<0||index>=batches.length)return false;
   batchIndex=index;result=null;error='';phase='mapped';emit();return true;
  },
  preview(){if(!current()||busy||!batches.length)return Promise.resolve(false);const status=importMappingStatus(headers,mapping,customMapping);if(status.missing.length||status.duplicates)return Promise.resolve(false);const sourceRows=rows,sourceMapping=mapping;result=null;phase='loading';return run(async(t,signal)=>{if(!await permission(t))return false;const body=input();if(body.mappedFieldVersions)await verifyImportFields(client,body);if(!active(t))return false;let value=await sdk.preview({...body,signal});if(!active(t))return false;
   if(batches.length>1){
    const ids=[...new Set(value.rows.map(row=>row.sourceRecordId).filter(validSourceId))];
    const matches=await sdk.reconcile(ids,signal);
    if(!active(t))return false;
    identities??=countFileIdentities(rows,mapping);
    value=reviewFileBatch(value,batches[batchIndex].start,identities,matches);
   }
   const fresh=definitions?await verifyImportFields(client,body):null;if(!active(t)||sourceRows!==rows||sourceMapping!==mapping||!await permission(t))return false;definitions=fresh;result=value;phase='ready';return true;});},
  captureProposal(){if(!current()||busy||phase!=='ready'||!result)return null;const sourceRows=rows,sourceMapping=mapping,sourceResult=result,proposal=input();return Object.freeze({input:proposal,preview:sourceResult,current:()=>current()&&!busy&&phase==='ready'&&rows===sourceRows&&mapping===sourceMapping&&result===sourceResult});},
  clear:()=>clear(),hide:()=>clear('hidden'),dispose(){if(!alive)return;alive=false;epoch++;abort?.abort();busy=false;erase();phase='unavailable';}
 });
}
