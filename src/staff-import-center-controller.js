import {importBatchReviewReference,projectImportBatchReview} from './staff-import-batch-review.js';
import {clientAssetId as uuid} from './staff-client-asset-sdk.js';
import {staffImportFilters,projectImportReadPage,importReadIdentity} from './staff-import-center-sdk.js';
const required=['agency.access.manage','clients.read','claims.read'];
export function createStaffImportCenterController({client,getContext,isActive=()=>true,onChange=()=>{},onAuthError=()=>{},timeoutMs=15000}={}){
 if(typeof client?.importCenter!=='function'||typeof client?.readCapabilitiesSnapshot!=='function'||typeof getContext!=='function'||!Number.isInteger(timeoutMs)||timeoutMs<1||timeoutMs>30000)throw TypeError('A bounded current Staff import workspace is required.');
 const auth=getContext(),agency=auth?.selectedAgency,identity={agencyId:agency?.agencyId,membershipId:agency?.membershipId,role:agency?.role},sdk=client.importCenter();if(!uuid(identity.agencyId)||!uuid(identity.membershipId))throw TypeError('An exact agency membership is required.');
 let alive=true,epoch=0,expired=0,abort=null,busy=false,authorized=false,mode='batches',phase='idle',error='',items=[],cursor=null,preview=null,review=null;
 let draft={batches:staffImportFilters('batches'),records:staffImportFilters('records')},applied={...draft};const seen=new Set();
 function clear(reset=false){items=[];cursor=null;preview=null;review=null;seen.clear();if(reset){draft={batches:staffImportFilters('batches'),records:staffImportFilters('records')};applied={...draft};}}
 function current(){if(alive&&(!isActive()||getContext()!==auth||auth?.mode!=='workspace-unavailable'||auth.selectedAgency!==agency||Object.entries(identity).some(([key,value])=>agency[key]!==value))){alive=false;epoch++;abort?.abort();busy=authorized=false;clear(true);phase='unavailable';}return alive;}
 const owned=t=>current()&&epoch===t,active=t=>owned(t)&&expired!==t,emit=()=>{if(current())onChange();};
 async function permission(t){const caps=await client.readCapabilitiesSnapshot();if(!active(t))return false;if(caps?.role!==identity.role||!required.every(cap=>caps?.capabilities?.includes(cap)))throw Object.assign(Error('Current import read access is unavailable.'),{status:caps?.role!==identity.role?401:403});authorized=true;return true;}
 async function run(fn){
  if(!current()||busy)return false;const t=++epoch;abort?.abort();abort=new AbortController();const cycle=abort,signal=cycle.signal;busy=true;authorized=false;error='';let rejectAbort;const interrupted=new Promise((_,reject)=>{rejectAbort=reject;}),onAbort=()=>rejectAbort(Object.assign(Error('Import cycle cancelled or timed out.'),{name:'AbortError'}));signal.addEventListener('abort',onAbort,{once:true});const timer=setTimeout(()=>{expired=t;cycle.abort();},timeoutMs);emit();
  try{return await Promise.race([Promise.resolve().then(()=>active(t)&&!signal.aborted?fn(t,signal):false),interrupted]);}
  catch(e){if(owned(t)){clear([401,403].includes(e?.status));authorized=false;phase='error';error=[401,403].includes(e?.status)?'denied':[400,409,412].includes(e?.status)||e?.code==='IMPORT_READ_CHANGED'?'changed':'readError';if(e?.status===401)try{void Promise.resolve(onAuthError(e)).catch(()=>{});}catch{}}return false;}
  finally{clearTimeout(timer);signal.removeEventListener('abort',onAbort);if(owned(t)){busy=false;emit();}}
 }
 function query({more=false,filters=applied[mode]}={}){
  if(!current()||busy||more&&!cursor)return Promise.resolve(false);review=null;const target=mode,f=staffImportFilters(target,filters),after=more?cursor:null;if(!more){clear();applied[target]=f;}phase='loading';
  return run(async(t,signal)=>{if(!await permission(t))return false;const raw=await(target==='batches'?sdk.listBatches({...f,...(after?{cursor:after}:{}),signal}):sdk.listRecords({...f,...(after?{cursor:after}:{}),signal}));if(!active(t)||mode!==target)return false;const page=projectImportReadPage(raw,target,f);if(!await permission(t)||mode!==target)return false;const known=new Set(items.map(row=>importReadIdentity(target,row)));if(page.items.some(row=>known.has(importReadIdentity(target,row)))||page.nextCursor&&(page.nextCursor===after||seen.has(page.nextCursor)))throw Object.assign(Error('Import pagination changed or repeated an identity.'),{code:'IMPORT_READ_CHANGED'});if(after)seen.add(after);items=[...items,...page.items];cursor=page.nextCursor;phase='ready';preview=null;return true;});
 }
 const contains=row=>current()&&!busy&&authorized&&phase==='ready'&&items.includes(row);
 return Object.freeze({current,get state(){if(!current())return{available:false,busy:false,canRead:false,mode,phase:'unavailable',error:'contextChanged',draft:staffImportFilters(mode),applied:staffImportFilters(mode),items:[],cursor:null,preview:null,review:null};return{available:true,busy,canRead:authorized,mode,phase,error,draft:draft[mode],applied:applied[mode],items:[...items],cursor,preview,review};},
  edit(value){if(!current()||busy)return false;draft[mode]=staffImportFilters(mode,value);return true;},
  load:()=>query(),apply:()=>query({filters:draft[mode]}),more:()=>query({more:true}),
  clearFilters(){if(!current()||busy)return Promise.resolve(false);draft[mode]=staffImportFilters(mode);return query({filters:draft[mode]});},
  switchMode(next){if(!current()||busy||!['batches','records'].includes(next)||next===mode)return Promise.resolve(false);mode=next;return query();},
  showBatchRecords(row){if(mode!=='batches'||!contains(row))return Promise.resolve(false);const source=row.source,batchId=row.id;mode='records';draft.records=staffImportFilters('records',{source,batchId});return query({filters:draft.records});},
  clearBatch(){if(!current()||busy||mode!=='records')return Promise.resolve(false);draft.records=staffImportFilters('records',{...draft.records,batchId:null});return query({filters:draft.records});},
  reviewBatch(row){if(mode!=='batches'||!contains(row))return Promise.resolve(false);const reference=importBatchReviewReference(row);review=preview=null;return run(async(t,signal)=>{if(!await permission(t))return false;const raw=await sdk.reviewBatch({reference,signal});if(!active(t)||mode!=='batches'||!items.includes(row))return false;const value=projectImportBatchReview(raw,reference);if(!await permission(t)||!items.includes(row))return false;review=Object.freeze({row,reference,value,changed:value.version!==reference.version});phase='ready';return true;});},
  refreshReview(){return review?this.reviewBatch(review.row):Promise.resolve(false);},
  closeReview(){if(!current()||busy||!review)return false;review=null;emit();return true;},
  eligibility(row){if(mode!=='batches'||!contains(row)||row.status!=='applied')return Promise.resolve(false);const ref=Object.freeze({batchId:row.id,version:row.version});review=preview=null;return run(async(t,signal)=>{if(!await permission(t))return false;const value=await sdk.reversalPreview({...ref,signal});if(!active(t)||mode!=='batches'||!items.includes(row)||!await permission(t))return false;preview=Object.freeze({reference:ref,value});phase='ready';return true;});},
  openClaim(row,navigate){if(mode!=='records'||!contains(row)||row.reversed||!uuid(row.claimId)||typeof navigate!=='function')return Promise.resolve(false);return run(async t=>{if(!await permission(t)||!items.includes(row)||row.reversed)return false;const proof=()=>active(t)&&mode==='records'&&items.includes(row)&&!row.reversed;await navigate(row.claimId,proof);if(!proof())return false;return permission(t);});},
  hide(){if(!current())return;epoch++;abort?.abort();busy=authorized=false;clear(true);phase='hidden';error='';emit();},
  dispose(){if(!alive)return;alive=false;epoch++;abort?.abort();busy=authorized=false;clear(true);phase='unavailable';}
 });
}
