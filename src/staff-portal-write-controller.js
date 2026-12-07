import {calendarInputToUtc} from './calendar-time.js';
import{createPortalWriteJournal,portalWriteDigest}from'./staff-portal-write-journal.js';
const transitions={new:['new','in_review','closed'],in_review:['in_review','answered','closed'],answered:['answered','in_review','closed'],closed:['closed']};
export const portalWriteStatuses=status=>[...(transitions[status]??[])];
const explicitInstantPattern=/^((?!0000)\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2}):(\d{2})(?:\.(\d{1,9}))?(Z|[+-](?:0\d|1\d|2[0-3]):[0-5]\d)$/;
function explicitInstant(value){
 const match=explicitInstantPattern.exec(value);
 if(!match)return null;
 const [year,month,day,hour,minute,second]=match.slice(1,7).map(Number),civil=new Date(0);
 civil.setUTCFullYear(year,month-1,day);civil.setUTCHours(hour,minute,second,0);
 if(civil.getUTCFullYear()!==year||civil.getUTCMonth()+1!==month||civil.getUTCDate()!==day||civil.getUTCHours()!==hour||civil.getUTCMinutes()!==minute||civil.getUTCSeconds()!==second||!Number.isFinite(Date.parse(value)))throw Error('invalid');
 return value;
}
function appointmentInstant(value,timeZone){return explicitInstant(value)??calendarInputToUtc(value,timeZone)}
function payload(kind,fields,row,timeZone){
 if(!fields||typeof fields!=='object'||![Object.prototype,null].includes(Object.getPrototypeOf(fields))||Reflect.ownKeys(fields).some(k=>typeof k!=='string'||!Object.hasOwn(Object.getOwnPropertyDescriptor(fields,k),'value')))throw Error('invalid');
 if(kind==='update'){
  if(Object.keys(fields).sort().join(',')!=='response,status'||!transitions[row.status]?.includes(fields.status)||typeof fields.response!=='string'||fields.response.length>2000)throw Error('invalid');
  const response=fields.response.trim();if(fields.status==='answered'&&!response||fields.status==='new'&&response)throw Error('invalid');return Object.freeze({status:fields.status,response});
 }
 if(Object.keys(fields).sort().join(',')!=='description,endsAt,location,startsAt,title'||row.category!=='appointment'||row.status!=='in_review'||typeof fields.title!=='string'||!fields.title.trim()||fields.title.length>200||typeof fields.location!=='string'||fields.location.length>300||typeof fields.description!=='string'||fields.description.length>2000)throw Error('invalid');
 const startsAt=appointmentInstant(fields.startsAt,timeZone),endsAt=appointmentInstant(fields.endsAt,timeZone);
 if(Date.parse(endsAt)<=Date.parse(startsAt))throw Error('invalid');
 return Object.freeze({title:fields.title.trim(),startsAt,endsAt,location:fields.location.trim(),description:fields.description});
}
export function createStaffPortalWriteController({client,getContext,getRecord,current:readerCurrent=()=>true,onDenied=()=>{},onCommitted=async()=>true,storage,readScheduleZone,nonce=()=>globalThis.crypto.randomUUID(),digest=portalWriteDigest}={}){
 const auth=getContext(),scope=auth?.selectedAgency,agencyId=scope?.agencyId,membershipId=scope?.membershipId,role=scope?.role;let alive=true,busy=false,form=null,review=null,attempt=null,message='',committed=null,storageFailed=false;const listeners=new Set();
 const current=()=>alive&&readerCurrent()&&getContext()===auth&&auth?.mode==='workspace-unavailable'&&auth.selectedAgency?.agencyId===agencyId&&auth.selectedAgency?.membershipId===membershipId&&auth.selectedAgency?.role===role;
 const journal=createPortalWriteJournal({agencyId,membershipId,role,current,storage});
 const emit=()=>{if(current())for(const fn of listeners)fn()},pending=()=>journal.read(),blocked=()=>{const p=pending();return p.marker||p.error||storageFailed};
 async function permission(kind){const caps=await client.readCapabilitiesSnapshot();if(!current())return false;if(caps.role!==role)throw Object.assign(Error(),{status:401});if(!['claims.read','portal_requests.read','portal_requests.write',...(kind==='schedule'?['calendar.write']:[])].every(k=>caps.capabilities.includes(k)))throw Object.assign(Error(),{status:403});return caps}
 async function zone(caps){
  if(readScheduleZone&&caps.capabilities.includes('calendar.read'))return {...await readScheduleZone(),source:'agency'};
  return {timeZone:Intl.DateTimeFormat().resolvedOptions().timeZone,source:'browser'};
 }
 async function run(fn){if(!current()||busy)return false;busy=true;message='';emit();try{return await fn()}catch(e){if(!current())return false;if([401,403,404].includes(e.status)){form=review=null;attempt=null;message=e.status===401?'session':'denied';await onDenied(e)}else message=[409,412].includes(e.status)?'changed':e.message==='storage'?'storage':'uncertain';return false}finally{if(current()){busy=false;emit()}}}
 async function resolve(marker,result){if(!current()||!journal.matches(marker))return false;
  if(result.state==='committed'||result.state==='cancelled'){
   committed=result.state==='committed'?Object.freeze({claimId:marker.claimId,requestId:marker.requestId,kind:marker.kind,recordId:result.recordId}):null;attempt=null;form=review=null;
   try{journal.retire(marker);storageFailed=false}catch{storageFailed=true;message=committed?'savedStorage':'storage';return false}
   message=committed?'saved':'fenced';return true;
  }
  message=result.state==='legacy'?'legacy':'unknown';return false;
 }
 async function reconcile(){if(!current()||!committed||blocked())return false;const saved=committed;try{const ok=await onCommitted(saved);if(!current()||committed!==saved)return false;message=ok?'saved':'savedRefresh';emit();return Boolean(ok)}catch(e){if(current()&&committed===saved){if([401,403,404].includes(e.status)){try{await onDenied(e)}catch{}}if(current()&&committed===saved){message='savedRefresh';emit()}}return false}}
 const api={current,locked:()=>current()&&Boolean(busy||form),
  get state(){if(!current())return{form:null,review:null,busy:false,marker:null,storageError:false,message:'',canRetry:false,committed:null};const p=pending();return{form:form?{...form,fields:{...form.fields}}:null,review,busy,marker:p.marker,storageError:Boolean(p.error||storageFailed),message,canRetry:Boolean(attempt&&p.marker&&journal.matches(attempt.marker)),committed}},
  subscribe(fn){listeners.add(fn);return()=>listeners.delete(fn)},
  begin(kind='update'){if(!current()||busy||form||blocked()||!['update','schedule'].includes(kind))return Promise.resolve(false);const row=getRecord();if(!row)return Promise.resolve(false);return run(async()=>{const caps=await permission(kind);if(!caps||getRecord()!==row)return false;const fresh=await client.readPortalRequest(row.claimId,row.id);if(!current()||getRecord()!==row)return false;if(fresh.version!==row.version||fresh.claimId!==row.claimId||fresh.id!==row.id)throw Object.assign(Error(),{status:409});if(kind==='schedule'&&(row.category!=='appointment'||row.status!=='in_review'))return false;const civil=kind==='schedule'?await zone(caps):null;if(!current()||getRecord()!==row)return false;form={kind,row,civil,fields:kind==='update'?{status:row.status,response:row.response??''}:{title:row.title,startsAt:'',endsAt:'',location:'',description:''}};review=null;committed=null;return true})},
  edit(fields){if(!current()||busy||!form||review||blocked())return false;form={...form,fields:{...fields}};return true},
  review(){if(!current()||busy||!form||review||blocked())return false;try{if(getRecord()!==form.row)throw Error();review=Object.freeze({kind:form.kind,row:form.row,civil:form.civil,body:payload(form.kind,form.fields,form.row,form.civil?.timeZone)});message='review';emit();return true}catch{message='invalid';emit();return false}},
  back(){if(!current()||busy||blocked())return false;review=null;message='';emit();return true},
  close(){if(!current()||busy||blocked())return false;form=review=null;message='';emit();return true},
  async confirm(){if(!current()||busy||!review||blocked())return false;const preview=review;const ok=await run(async()=>{
   const caps=await permission(preview.kind);if(!caps||getRecord()!==preview.row)return false;
   if(preview.civil){const civil=await zone(caps);if(!current()||review!==preview)return false;if(civil.source!==preview.civil.source||civil.timeZone!==preview.civil.timeZone||civil.settingsVersion!==preview.civil.settingsVersion){form=review=null;throw Object.assign(Error(),{status:412})}}
   const fresh=await client.readPortalRequest(preview.row.claimId,preview.row.id);if(!current()||review!==preview||getRecord()!==preview.row)return false;if(fresh.version!==preview.row.version||fresh.id!==preview.row.id||fresh.claimId!==preview.row.claimId){form=review=null;throw Object.assign(Error(),{status:412})}
   const hash=await digest(preview.kind,preview.row.claimId,preview.row.id,preview.row.version,preview.body);if(!current()||review!==preview||getRecord()!==preview.row)return false;
   const marker=journal.retain({claimId:preview.row.claimId,requestId:preview.row.id,kind:preview.kind,expectedVersion:preview.row.version,key:nonce(),digest:hash});attempt=Object.freeze({marker,body:preview.body});form=review=null;
   const row=await client[marker.kind==='schedule'?'schedulePortalRequest':'updatePortalRequest'](marker.claimId,marker.requestId,marker.expectedVersion,attempt.body,marker.key);if(!current()||!journal.matches(marker))return false;
   return resolve(marker,{state:'committed',recordId:row.id});
  });if(ok&&committed)await reconcile();return ok},
  async recover(mode='read'){if(!current()||busy||!['read','fence','retry'].includes(mode))return false;const p=pending();if(!p.marker||p.error)return false;const marker=p.marker;const ok=await run(async()=>{
   if(!await permission(marker.kind)||!journal.matches(marker))return false;
   const result=await client[mode==='fence'?'cancelPortalWriteIntent':'readPortalWriteIntent'](marker.claimId,marker.requestId,marker.kind,marker.expectedVersion,marker.key);if(!current()||!journal.matches(marker))return false;
   if(mode==='retry'&&['unknown','legacy'].includes(result.state)&&attempt&&journal.matches(attempt.marker)){
    const saved=attempt;const hash=await digest(marker.kind,marker.claimId,marker.requestId,marker.expectedVersion,saved.body);if(!current()||attempt!==saved||!journal.matches(marker)||hash!==marker.digest)return false;
    const row=await client[marker.kind==='schedule'?'schedulePortalRequest':'updatePortalRequest'](marker.claimId,marker.requestId,marker.expectedVersion,saved.body,marker.key);if(!current()||!journal.matches(marker))return false;return resolve(marker,{state:'committed',recordId:row.id});
   }
   return resolve(marker,result);
  });if(ok&&committed)await reconcile();return ok},
  refreshCommitted(){if(!current()||busy||!committed||blocked())return Promise.resolve(false);return reconcile()},
  dispose(){alive=false;form=review=attempt=committed=null;listeners.clear()}
 };return Object.freeze(api);
}
