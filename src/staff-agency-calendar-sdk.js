import {validateCalendarDateRange} from './calendar-date-range.js';
const uuid=/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const eventTypes=['appointment','inspection','call','meeting','reminder'],eventStates=['scheduled','completed','cancelled'],taskStates=['open','in_progress','blocked','done','cancelled'];
const invalid=()=>{throw Object.assign(Error('The agency calendar response is invalid.'),{code:'STAFF_AGENCY_CALENDAR_RESPONSE_INVALID'})};
function closed(v,required,optional=[]){if(!v||![Object.prototype,null].includes(Object.getPrototypeOf(v)))invalid();const keys=Reflect.ownKeys(v);if(required.some(k=>!Object.hasOwn(v,k))||keys.some(k=>typeof k!=='string'||![...required,...optional].includes(k)||!Object.hasOwn(Object.getOwnPropertyDescriptor(v,k),'value')||!Object.getOwnPropertyDescriptor(v,k).enumerable))invalid();return v}
const id=v=>typeof v==='string'&&uuid.test(v)?v.toLowerCase():invalid();
const nullable=(v,project)=>v===null?null:project(v);
const text=(v,max,{empty=false}={})=>typeof v==='string'&&v.length<=max&&(empty||v.length)?v:invalid();
const one=(v,values)=>values.includes(v)?v:invalid();
function time(v){if(typeof v!=='string'||!/^(?!0000)\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,6})?Z$/.test(v)||!Number.isFinite(Date.parse(v)))invalid();const normalized=v.replace(/(?:\.(\d+))?Z$/,(_,digits)=>'.'+(digits||'').padEnd(6,'0')+'Z');if(new Date(v).toISOString()!==normalized.slice(0,23)+'Z')invalid();return v}
const orderTime=v=>time(v).replace(/(?:\.(\d+))?Z$/,(_,digits)=>'.'+(digits||'').padEnd(6,'0')+'Z');
function version(v){if(!Number.isSafeInteger(v)||v<1)invalid();return v}
function event(v){closed(v,['id','claimId','title','description','eventType','startsAt','endsAt','location','assigneeMembershipId','status','version','createdAt','updatedAt']);if(orderTime(v.endsAt)<=orderTime(v.startsAt))invalid();return Object.freeze({id:id(v.id),claimId:nullable(v.claimId,id),title:text(v.title,200),description:text(v.description,2000,{empty:true}),eventType:one(v.eventType,eventTypes),startsAt:time(v.startsAt),endsAt:time(v.endsAt),location:text(v.location,300,{empty:true}),assigneeMembershipId:nullable(v.assigneeMembershipId,id),status:one(v.status,eventStates),version:version(v.version),createdAt:time(v.createdAt),updatedAt:time(v.updatedAt)})}
function task(v){closed(v,['id','claimId','clientId','title','assigneeMembershipId','dueAt','priority','status','checklistRequired','version','createdAt'],['updatedAt']);if(v.claimId!==null&&v.clientId!==null||typeof v.checklistRequired!=='boolean'||v.dueAt===null)invalid();return Object.freeze({id:id(v.id),claimId:nullable(v.claimId,id),clientId:nullable(v.clientId,id),title:text(v.title,200),assigneeMembershipId:nullable(v.assigneeMembershipId,id),dueAt:time(v.dueAt),priority:one(v.priority,['low','normal','high','urgent']),status:one(v.status,taskStates),checklistRequired:v.checklistRequired,version:version(v.version),createdAt:time(v.createdAt),...(Object.hasOwn(v,'updatedAt')?{updatedAt:time(v.updatedAt)}:{})})}
function options(input,kind){
 closed(input,[],kind==='reminders'?['q','cursor','asOf']:['from','to','q','status','eventType','cursor']);
 if(kind!=='reminders'){try{validateCalendarDateRange(input.from,input.to)}catch{throw TypeError('A valid civil date range is required.')}}
 if(input.q!==undefined&&(typeof input.q!=='string'||input.q.length>100)||input.cursor!==undefined&&input.cursor!==null&&(typeof input.cursor!=='string'||!input.cursor.trim()||input.cursor.length>500)||kind==='tasks'&&input.eventType!==undefined||input.status!==undefined&&!['',...(kind==='tasks'?taskStates:eventStates)].includes(input.status)||input.eventType!==undefined&&!['',...eventTypes].includes(input.eventType))throw TypeError('Invalid agency calendar filters.');
 if(kind==='reminders'&&(input.cursor&&!input.asOf||input.asOf!==undefined&&(typeof input.asOf!=='string'||!/^(?!0000)\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{6}Z$/.test(input.asOf))))throw TypeError('Reminder pagination requires its original cutoff.');
 if(input.asOf!==undefined)time(input.asOf);
 const query=new URLSearchParams(kind==='reminders'?{view:'reminder_backlog',limit:'25'}:{from:input.from,to:input.to,limit:'25'});
 for(const key of ['q','status','eventType','cursor','asOf'])if(input[key]&&(key!=='q'||input.q.trim()))query.set(key,key==='q'?input[key].trim():input[key]);
 return query;
}
function page(v,input,kind){
 closed(v,['items','nextCursor'],kind==='reminders'?['asOf']:[]);
 if(!Array.isArray(v.items)||v.items.length>25||Reflect.ownKeys(v.items).length!==v.items.length+1||v.nextCursor!==null&&(typeof v.nextCursor!=='string'||!v.nextCursor.trim()||v.nextCursor.length>500)||input.cursor&&v.nextCursor===input.cursor)invalid();
 let previous=null;const seen=new Set(),items=[];
 for(let i=0;i<v.items.length;i++){const d=Object.getOwnPropertyDescriptor(v.items,String(i));if(!d||!Object.hasOwn(d,'value'))invalid();const row=(kind==='tasks'?task:event)(d.value),sort=orderTime(kind==='tasks'?row.dueAt:row.startsAt)+'|'+row.id;if(seen.has(row.id)||previous!==null&&sort<=previous||input.status&&row.status!==input.status||input.eventType&&row.eventType!==input.eventType)invalid();seen.add(row.id);previous=sort;items.push(row)}
 if(kind==='reminders'){if(typeof v.asOf!=='string'||!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{6}Z$/.test(v.asOf))invalid();time(v.asOf);if(input.asOf&&input.asOf!==v.asOf||items.some(row=>row.eventType!=='reminder'||row.status!=='scheduled'||orderTime(row.startsAt)>v.asOf))invalid()}
 return Object.freeze({items:Object.freeze(items),nextCursor:v.nextCursor,...(kind==='reminders'?{asOf:v.asOf}:{})});
}
export function createStaffAgencyCalendarSdk({read}){
 if(typeof read!=='function')throw TypeError('Authenticated calendar reader required.');
 const list=async(input,kind)=>{const query=options(input,kind),scope=Object.freeze({...input});return page(await read('/v1/calendar/'+(kind==='tasks'?'tasks':'events')+'?'+query),scope,kind)};
 return Object.freeze({events:(input={})=>list(input,'events'),tasks:(input={})=>list(input,'tasks'),reminders:(input={})=>list(input,'reminders'),async event(idValue){const target=id(idValue),row=event(await read('/v1/calendar/events/'+target));if(row.id!==target)invalid();return row},async context(kind){if(!['events','tasks'].includes(kind))throw TypeError('An authorized Calendar lane is required.');const body=await read('/v1/calendar/'+kind+'/context');closed(body,['timeZone','settingsVersion']);text(body.timeZone,64);version(body.settingsVersion);try{new Intl.DateTimeFormat('en',{timeZone:body.timeZone}).format(0)}catch{invalid()}return Object.freeze({timeZone:body.timeZone,settingsVersion:body.settingsVersion})}});
}
