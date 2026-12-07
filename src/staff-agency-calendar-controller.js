import {calendarRangeForDate} from './calendar-date-range.js';
import {calendarDateKey} from './calendar-time.js';
import {createAgencyCalendarCreation} from './agency-calendar-creation.js';
import {createAgencyCalendarCommands} from './agency-calendar-commands.js';
const kinds=['events','tasks','reminders'],cap=kind=>kind==='tasks'?'tasks.read':'calendar.read';
const filters=kind=>({q:'',...(kind==='reminders'?{}:kind==='tasks'?{status:''}:{status:'',eventType:''})});
const lane=kind=>({page:null,context:null,busy:false,error:'',filters:filters(kind),draft:filters(kind),token:0,seen:new Set()});
const fingerprint=s=>JSON.stringify([s.role,s.accessPolicyVersion,Object.entries(s.accessPolicy).sort()]);
export function createStaffAgencyCalendarController({client,getContext,getStorage,onChange=()=>{},onAuthError=()=>{},onOpenTask=()=>{},now=()=>new Date()}){
 const origin=getContext(),agency=origin?.selectedAgency,identity={agencyId:agency?.agencyId,membershipId:agency?.membershipId,role:agency?.role};
 let disposed=false,generation=0,exactIntent=0,sdk=null,receipt=null,civil=null,verified=false,checking=false,message='unverified',caps=[],range=null,anchor='',monthDraft='',dateDraft='',layout='month',period='month',detail=null,detailToken=0,detailBusy=false,detailError='',detailOwner=null;
 let creation,commands;let lanes=Object.fromEntries(kinds.map(k=>[k,lane(k)]));
 const current=()=>{try{return!disposed&&origin?.mode==='workspace-unavailable'&&getContext()===origin&&origin.selectedAgency===agency&&Object.entries(identity).every(([k,v])=>typeof v==='string'&&v&&agency[k]===v)}catch{return false}};
 const emit=()=>{if(!disposed)onChange()};
 function clear(reason){if(reason!=='unverified'){range=null;anchor='';monthDraft='';dateDraft='';layout='month';period='month'}generation++;exactIntent++;creation?.reset();commands?.reset();detailToken++;verified=false;checking=false;message=reason;caps=[];receipt=null;civil=null;detail=null;detailBusy=false;detailError='';detailOwner=null;lanes=Object.fromEntries(kinds.map(k=>[k,lane(k)]));}
 const own=g=>current()&&g===generation;
 const allowed=k=>verified&&caps.includes(cap(k));
 function clearDetail(){detail=null;detailToken++;detailBusy=false;detailError='';detailOwner=null}
 function retire(kind,reason='denied'){const old=lanes[kind];lanes[kind]=lane(kind);lanes[kind].token=old.token+1;lanes[kind].error=reason;if(detailOwner===kind)clearDetail()}
 function failure(error){if(error?.status===401){clear('denied');emit();void onAuthError(error);return true}return false}
 async function permission(g){
  const snapshot=await client.readCapabilitiesSnapshot();if(!own(g))return false;
  if(snapshot?.role!==identity.role||!Array.isArray(snapshot.capabilities)||snapshot.capabilities.some(k=>typeof k!=='string')||!snapshot.accessPolicy||!Number.isSafeInteger(snapshot.accessPolicyVersion)||snapshot.accessPolicyVersion<0){clear('denied');emit();return false}
  const next=fingerprint(snapshot);if(receipt!==null&&receipt!==next){clear('changed');emit();return false}
  if(receipt===null){receipt=next;caps=[...snapshot.capabilities];verified=true}else{const lost=caps.filter(k=>!snapshot.capabilities.includes(k));caps=caps.filter(k=>snapshot.capabilities.includes(k));if(lost.some(k=>['calendar.read','calendar.write'].includes(k))){creation?.reset();commands?.reset();}for(const k of kinds)if(lost.includes(cap(k)))retire(k);if(lost.includes('clients.read')&&caps.includes('tasks.read'))retire('tasks','changed');if(lost.length)emit()}
  return true;
 }
 function context(value,g){if(!own(g))return false;if(civil&&(civil.settingsVersion!==value.settingsVersion||civil.timeZone!==value.timeZone)){clear('zoneChanged');emit();return false}civil=value;if(!range){anchor=calendarDateKey(now(),value.timeZone);monthDraft=anchor.slice(0,7);dateDraft=anchor;range=calendarRangeForDate({date:anchor,view:period})}return true}
 async function load(kind,{more=false,keepExact=null}={}){
  if(keepExact===null)exactIntent++;
  if(!current()||!kinds.includes(kind)||!allowed(kind))return false;
  const g=generation,parent=lanes[kind];if(parent.busy||more&&!parent.page?.nextCursor)return false;
  const token=++parent.token,cursor=more?parent.page.nextCursor:null,base=parent.page;parent.busy=true;parent.error='';if(!more){parent.page=null;if(detailOwner===kind)clearDetail()}emit();
   const active=()=>own(g)&&lanes[kind]===parent&&parent.token===token&&allowed(kind)&&(keepExact===null||exactIntent===keepExact);
  try{
   if(!await permission(g)||!active())return false;const before=await sdk.context(kind==='tasks'?'tasks':'events');if(!active()||!context(before,g))return false;
   if(more&&(!parent.context||parent.context.settingsVersion!==before.settingsVersion||parent.context.timeZone!==before.timeZone))throw Object.assign(Error(),{code:'CALENDAR_CONTEXT_CHANGED'});
   const query={...(kind==='reminders'?{}:range),...parent.filters,...(cursor?{cursor}:{}),...(kind==='reminders'&&more?{asOf:base.asOf}:{})};
   const page=await sdk[kind](query);if(!active())return false;const after=await sdk.context(kind==='tasks'?'tasks':'events');if(!active()||!context(after,g)||!await permission(g)||!active())return false;
   if(before.timeZone!==after.timeZone||before.settingsVersion!==after.settingsVersion)throw Object.assign(Error(),{code:'CALENDAR_CONTEXT_CHANGED'});
   if(kind==='tasks'&&!caps.includes('clients.read')&&page.items.some(row=>row.clientId!==null))throw Object.assign(Error(),{status:409});
   if(kind!=='reminders'&&page.items.some(row=>{const day=calendarDateKey(kind==='tasks'?row.dueAt:row.startsAt,after.timeZone);return day<query.from||day>=query.to}))throw Object.assign(Error(),{status:409});
   if(kind==='reminders'&&more&&page.asOf!==base.asOf)throw Object.assign(Error(),{status:409});
   const sort=row=>(kind==='tasks'?row.dueAt:row.startsAt).replace(/(?:\.(\d+))?Z$/,(_,digits)=>'.'+(digits||'').padEnd(6,'0')+'Z')+'|'+row.id;
   if(more&&base.items.length&&page.items.length&&sort(page.items[0])<=sort(base.items.at(-1)))throw Object.assign(Error(),{status:409});
   if(cursor&&(page.nextCursor===cursor||parent.seen.has(page.nextCursor))||more&&page.items.some(row=>base.items.some(old=>old.id===row.id)))throw Object.assign(Error(),{status:409});
   if(!more)parent.seen.clear();if(cursor)parent.seen.add(cursor);
   parent.context=after;parent.page=Object.freeze({...page,items:Object.freeze(more?[...base.items,...page.items]:[...page.items])});return true;
  }catch(error){if(!active())return false;if(failure(error))return false;if(error.code==='CALENDAR_CONTEXT_CHANGED'){clear('zoneChanged');return false}if(error.status===403){caps=caps.filter(c=>c!==cap(kind));for(const k of kinds)if(cap(k)===cap(kind))retire(k)}else if([400,404,409].includes(error.status)){parent.page=null;parent.context=null;parent.error='changed'}else parent.error='readError';return false}
  finally{if(own(g)&&lanes[kind]===parent&&parent.token===token)parent.busy=false;emit()}
 }
 const writable=()=>!checking&&Boolean(civil)&&allowed('events')&&caps.includes('calendar.write'),sameCivil=(a,b)=>a&&b&&a.timeZone===b.timeZone&&a.settingsVersion===b.settingsVersion;
 const readable=()=>!checking&&Boolean(civil)&&allowed('events');
 const captureAuthority=()=>current()&&readable()&&civil?{generation,receipt,civil:{...civil}}:null;
 async function checkAuthority(proof,{write=false}={}){const active=()=>proof&&own(proof.generation)&&readable()&&(!write||writable())&&receipt===proof.receipt&&sameCivil(civil,proof.civil);if(!active()||!await permission(proof.generation)||!active())return false;const next=await sdk.context('events');if(!active()||!context(next,proof.generation)||!active()||!await permission(proof.generation))return false;return active()}
 function commandError(error){if(failure(error))return;if(error.status===403){caps=caps.filter(c=>c!=='calendar.write');creation.reset();commands.reset();emit()}}
 async function refreshEvents(record=null){for(const k of ['events','reminders']){lanes[k].token++;lanes[k].busy=false;lanes[k].page=null;lanes[k].error='';if(detailOwner===k)clearDetail()}await Promise.all(['events','reminders'].filter(allowed).map(k=>load(k)));if(record?.id&&record.claimId&&current()&&allowed('events'))await api.openExact(record.id,record.claimId)}
 commands=createAgencyCalendarCommands({client,getContext,getStorage,current,canRead:readable,canWrite:writable,captureAuthority,checkAuthority,onChange:emit,onError:commandError,onResolved:refreshEvents,
  peerPending(){if(!creation)return false;const s=creation.view();return Boolean(s.draft||s.review||s.busy||s.pending||s.storageError)}
 });
 creation=createAgencyCalendarCreation({client,getContext,getStorage,current,canWrite:writable,isBlocked:()=>commands.blocksCreation(),now,onChange:emit,
  captureAuthority:()=>current()&&writable()&&civil?{generation,receipt,civil:{...civil}}:null,
  async checkAuthority(proof){const active=()=>proof&&own(proof.generation)&&writable()&&receipt===proof.receipt&&sameCivil(civil,proof.civil);if(!active()||!await permission(proof.generation)||!active())return false;const next=await sdk.context('events');if(!active()||!context(next,proof.generation)||!active()||!await permission(proof.generation))return false;return active()},
  onError(error){if(failure(error))return;if(error.status===403){caps=caps.filter(c=>c!=='calendar.write');creation.reset();emit()}},
  onResolved:refreshEvents,
 });
 const navigationBlocked=()=>{const a=creation.view(),b=commands.view();return checking||Boolean(a.draft||a.review||a.busy||a.pending||b.draft||b.review||b.busy||b.pending||writable()&&(a.storageError||b.storageError))};
 async function selectDate(value,view=period,keepExact=null){
  if(keepExact===null)exactIntent++;
  if(!current()||!verified||!civil||navigationBlocked())return false;
  let next;try{next=calendarRangeForDate({date:value,view})}catch{return false}
  const changed=!range||range.from!==next.from||range.to!==next.to;
  anchor=value;dateDraft=value;monthDraft=value.slice(0,7);period=view;
  if(changed){if(detailOwner!=='reminders')clearDetail();range=next;for(const k of ['events','tasks']){lanes[k].token++;lanes[k].busy=false;lanes[k].page=null;lanes[k].context=null;lanes[k].error=''}}
  emit();if(changed)await Promise.all(['events','tasks'].filter(allowed).map(k=>load(k,{keepExact})));return keepExact===null||exactIntent===keepExact;
 }
 const api={current,creation,commands,
  view(){if(!current())clear('context');return{verified,checking,message,caps:[...caps],range:range?{...range}:null,anchor,monthDraft,dateDraft,layout,period,navigationBlocked:navigationBlocked(),civil,detail,detailBusy,detailError,creation:creation.view(),commands:commands.view(),lanes:Object.fromEntries(kinds.map(k=>{const v=lanes[k];return[k,{page:v.page,context:v.context,busy:v.busy,error:v.error,filters:{...v.filters},draft:{...v.draft},allowed:allowed(k)}]}))}},
  async verify(){if(!current()){clear('context');emit();return false}clear('unverified');checking=true;const g=generation;emit();try{if(!await permission(g)||!own(g))return false;sdk=await client.calendar();if(!own(g))return false;message='';await Promise.all(kinds.filter(allowed).map(k=>load(k)));return own(g)}catch(error){if(own(g)&&!failure(error)){clear(error.status===403?'denied':'readError');emit()}return false}finally{if(own(g))checking=false;emit()}},
  load,more:kind=>load(kind,{more:true}),
  draft(kind,value){exactIntent++;if(!current()||!allowed(kind)||!value||Object.keys(value).some(k=>!Object.hasOwn(filters(kind),k)))return false;lanes[kind].draft={...lanes[kind].draft,...value};return true},
  apply(kind){if(!current()||!allowed(kind)||lanes[kind].busy)return false;lanes[kind].filters={...lanes[kind].draft};lanes[kind].token++;lanes[kind].page=null;if(detailOwner===kind)clearDetail();return load(kind)},
  monthDraft(value){exactIntent++;if(current()&&!navigationBlocked())monthDraft=value},
  dateDraft(value){exactIntent++;if(current()&&!navigationBlocked())dateDraft=value},
  date:selectDate,
  async month(value,offset=0){let next;try{next=calendarRangeForDate({date:value+'-01',offset,view:period})}catch{return false}return selectDate(next.from)},
  async navigate(offset){if(!current()||!verified||!anchor||!Number.isSafeInteger(offset))return false;let next;try{next=calendarRangeForDate({date:anchor,view:period,offset})}catch{return false}return selectDate(next.from)},
  today(){if(!civil)return false;return selectDate(calendarDateKey(now(),civil.timeZone))},
  layout(value){exactIntent++;if(!current()||!verified||!['month','week','day','list'].includes(value)||navigationBlocked())return false;if(value==='list'){layout=value;emit();return true}let next;try{next=calendarRangeForDate({date:anchor,view:value})}catch{return false}layout=value;return selectDate(anchor,value)},
  day(value){if(!current()||!verified||navigationBlocked())return false;try{calendarRangeForDate({date:value,view:'day'})}catch{return false}layout='day';return selectDate(value,'day')},
  async open(kind,row,keepExact=null){if(keepExact===null)exactIntent++;if(!current()||!allowed(kind)||!lanes[kind].page?.items.includes(row))return false;const g=generation,parent=lanes[kind].page,token=++detailToken;detail=null;detailError='';detailBusy=true;detailOwner=kind;emit();const active=()=>own(g)&&token===detailToken&&allowed(kind)&&lanes[kind].page===parent&&parent.items.includes(row)&&(keepExact===null||exactIntent===keepExact);
   try{if(!await permission(g)||!active())return false;const before=await sdk.context(kind==='tasks'?'tasks':'events');if(!active()||!context(before,g))return false;if(kind==='tasks'){await onOpenTask(row.id,active);return active()}const value=await sdk.event(row.id);if(!active())return false;const after=await sdk.context('events');if(!active()||!context(after,g)||!await permission(g)||!active())return false;if(value.version!==row.version||value.claimId!==row.claimId)throw Object.assign(Error(),{status:409});detail=Object.freeze({kind,record:value});return true}catch(error){if(!active())return false;if(!failure(error)){if(error.status===403){caps=caps.filter(c=>c!==cap(kind));for(const k of kinds)if(cap(k)===cap(kind))retire(k)}else{detailError=[404,409].includes(error.status)?'changed':'readError';if(detailError==='changed')lanes[kind].page=null}}return false}finally{if(own(g)&&token===detailToken)detailBusy=false;emit()}},
  async openExact(eventId,expectedClaimId=null){if(!current()||!allowed('events')||navigationBlocked())return false;const g=generation,intent=++exactIntent;let token=++detailToken;detail=null;detailError='';detailBusy=true;detailOwner='events';emit();const activeIntent=()=>own(g)&&intent===exactIntent&&allowed('events');let active=()=>activeIntent()&&token===detailToken;try{if(!await permission(g)||!active())return false;const before=await sdk.context('events');if(!active()||!context(before,g))return false;const first=await sdk.event(eventId);if(!active())return false;const after=await sdk.context('events');if(!active()||!context(after,g)||!await permission(g)||!active())return false;if(first.id!==eventId||expectedClaimId!==null&&first.claimId!==expectedClaimId)throw Object.assign(Error(),{status:409});const day=calendarDateKey(first.startsAt,after.timeZone);detailBusy=false;emit();if(!activeIntent()||navigationBlocked())return false;layout='day';if(!await selectDate(day,'day',intent)||!activeIntent())return false;const page=lanes.events.page;if(!page)return false;const row=page.items.find(item=>item.id===eventId);if(row){if(expectedClaimId!==null&&row.claimId!==expectedClaimId||calendarDateKey(row.startsAt,after.timeZone)!==day)throw Object.assign(Error(),{status:409});return api.open('events',row,intent)}token=++detailToken;active=()=>activeIntent()&&token===detailToken;detail=null;detailError='';detailBusy=true;detailOwner='events';emit();if(!await permission(g)||!active())return false;const currentContext=await sdk.context('events');if(!active()||!context(currentContext,g)||currentContext.timeZone!==after.timeZone||currentContext.settingsVersion!==after.settingsVersion)return false;const record=await sdk.event(eventId);if(!active())return false;const confirmedContext=await sdk.context('events');if(!active()||!context(confirmedContext,g)||!await permission(g)||!active())return false;if(record.id!==eventId||expectedClaimId!==null&&record.claimId!==expectedClaimId||calendarDateKey(record.startsAt,confirmedContext.timeZone)!==day)throw Object.assign(Error(),{status:409});detail=Object.freeze({kind:'events',record});return true}catch(error){if(!activeIntent())return false;if(!failure(error)){if(error.status===403){caps=caps.filter(c=>c!=='calendar.read');for(const k of['events','reminders'])retire(k)}else detailError=[404,409].includes(error.status)?'changed':'readError'}return false}finally{if(own(g)&&token===detailToken)detailBusy=false;emit()}},
  dispose(){disposed=true;clear('context')}
 };
 return Object.freeze(api);
}
