import{createAgencyCalendarCreationJournal}from'./agency-calendar-creation-journal.js';
import{calendarCreationFieldsDigest}from'./staff-calendar-creation-journal.js';
import{calendarDateTimeInput,calendarInputToUtc}from'./calendar-time.js';
const names=['title','description','eventType','startsAt','endsAt','location'],types=['appointment','inspection','call','meeting','reminder'],uuid=v=>typeof v==='string'&&/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(v);
const fail=code=>Object.assign(Error(code),{code});
export function createAgencyCalendarCreation({client,getContext,getStorage,current,canWrite,isBlocked=()=>false,captureAuthority,checkAuthority,onChange=()=>{},onError=()=>{},onResolved=async()=>{},now=()=>new Date()}){
 const journal=createAgencyCalendarCreationJournal({getContext,getStorage,isCurrent:current});let epoch=0,busy=false,draft=null,review=null,error='',message='',memoryMarker=null;
 const own=token=>current()&&epoch===token,ready=()=>current()&&canWrite();
 function reset(){epoch++;busy=false;draft=null;review=null;error='';message=''}
 function inspect(){const s=journal.read(),mismatch=Boolean(memoryMarker&&(!s.marker||s.marker.key!==memoryMarker.key||s.marker.digest!==memoryMarker.digest));return{pending:Boolean(s.marker||memoryMarker),blocked:Boolean(s.blocked||isBlocked()),storageError:Boolean(s.error||mismatch),canRecover:!s.error&&(!s.marker||!memoryMarker||!mismatch)}}
 async function guard(proof,token,marker=null){if(!own(token)||!ready()||!await checkAuthority(proof)||!own(token)||!ready())throw fail('changed');if(marker&&!journal.matches(marker))throw fail('CALENDAR_CREATE_STORAGE')}
 function payload(fields,zone){if(!fields||names.some(k=>typeof fields[k]!=='string')||!fields.title.trim()||fields.title.trim().length>200||fields.description.length>2000||fields.location.length>300||!types.includes(fields.eventType))throw fail('invalid');let startsAt,endsAt;try{startsAt=calendarInputToUtc(fields.startsAt,zone);endsAt=calendarInputToUtc(fields.endsAt,zone)}catch{throw fail('invalid')}if(Date.parse(endsAt)<=Date.parse(startsAt))throw fail('invalid');return Object.freeze({title:fields.title.trim(),description:fields.description,eventType:fields.eventType,startsAt,endsAt,location:fields.location})}
 function clearPrivate(){draft=null;review=null}
 function handle(err,token,known=false){if(!own(token))return;const s=inspect();if(s.pending||s.storageError)clearPrivate();error=err.code==='confirmedStorage'?'confirmedStorage':err.code==='CALENDAR_CREATE_STORAGE'?(known?'confirmedStorage':'storage'):err.code==='invalid'?'invalid':err.code==='changed'?'changed':s.pending?'unconfirmed':'readError';onError(err)}
 async function settle(result,marker,proof,token,record=null){
  if(result?.claimId!==null||!['unknown','created','cancelled'].includes(result.state))throw fail('invalidResult');
  if(result.state==='unknown'){message='unknown';return false}
  if(result.state==='created'){if(!uuid(result.eventId))throw fail('invalidResult');record=record??await client.readCalendarEvent(null,result.eventId);await guard(proof,token,marker);if(record?.claimId!==null||record.id!==result.eventId||!Number.isSafeInteger(record.version)||record.version<1)throw fail('invalidResult')}
  else if(result.eventId!==null)throw fail('invalidResult');
  try{journal.retire(marker)}catch{throw fail(result.state==='created'?'confirmedStorage':'CALENDAR_CREATE_STORAGE')}
  if(!own(token))return false;memoryMarker=null;clearPrivate();error='';message=result.state;
  if(result.state==='created')await onResolved(record);return true;
 }
 const api={reset,
  view(){if(!ready()&&(draft||review||busy))reset();const s=inspect(),enabled=ready();return{canWrite:enabled,pending:s.pending,blocked:enabled&&s.blocked,storageError:enabled&&s.storageError,canRecover:enabled&&s.pending&&s.canRecover&&!busy,busy,draft:draft?{...draft}:null,review:review?{fields:{...review.fields},timeZone:review.proof.civil.timeZone}:null,error:enabled?error:'',message:enabled?message:'',canStart:enabled&&!s.pending&&!s.blocked&&!s.storageError&&!busy}},
  begin(){if(!api.view().canStart||draft||review)return false;const proof=captureAuthority();if(!proof)return false;const instant=now();draft={title:'',description:'',eventType:'appointment',startsAt:calendarDateTimeInput(instant,proof.civil.timeZone),endsAt:calendarDateTimeInput(new Date(instant.getTime()+3600000),proof.civil.timeZone),location:''};review=null;error='';message='';epoch++;onChange();return true},
  draft(value){if(!ready()||!draft||review||busy||!value||Object.keys(value).some(k=>!names.includes(k)||typeof value[k]!=='string'))return false;draft={...draft,...value};return true},
  dismiss(){if(busy)return false;epoch++;clearPrivate();error='';message='';onChange();return true},
  edit(){if(!ready()||busy||!review||inspect().pending)return false;epoch++;review=null;error='';onChange();return true},
  async prepare(){if(!ready()||busy||!draft||review||!api.view().canStart)return false;const token=++epoch,proof=captureAuthority();busy=true;error='';onChange();try{if(!proof)throw fail('changed');const fields=payload(draft,proof.civil.timeZone);await guard(proof,token);review={fields,proof};return true}catch(err){handle(err,token);return false}finally{if(own(token)){busy=false;onChange()}}},
  async confirm(){if(!ready()||busy||!review||!api.view().canStart)return false;const token=++epoch,selected=review;let marker=null,known=false;busy=true;error='';message='';onChange();
   try{await guard(selected.proof,token);const digest=await calendarCreationFieldsDigest(selected.fields);await guard(selected.proof,token);memoryMarker={key:crypto.randomUUID(),digest};marker=journal.retain(memoryMarker);memoryMarker=marker;await guard(selected.proof,token,marker);let result=await client.readCalendarCreationIntent(null,marker.key);await guard(selected.proof,token,marker);let record=null;
    if(result?.state==='unknown'){if(result.claimId!==null||result.eventId!==null)throw fail('invalidResult');await guard(selected.proof,token,marker);record=await client.createCalendarEvent(null,selected.fields,marker.key);known=true;await guard(selected.proof,token,marker);result={claimId:null,state:'created',eventId:record?.id}}
    return await settle(result,marker,selected.proof,token,record);
   }catch(err){if(err.code==='confirmedStorage')known=true;handle(err,token,known);return false}finally{if(own(token)){busy=false;onChange()}}
  },
  async recover({cancel=false}={}){if(!ready()||busy||!api.view().canRecover)return false;const s=journal.read();if(s.error)return false;let marker=s.marker;const token=++epoch,proof=captureAuthority();busy=true;clearPrivate();error='';message='';onChange();
   try{if(!proof)throw fail('changed');await guard(proof,token);if(!marker){if(!memoryMarker)throw fail('CALENDAR_CREATE_STORAGE');marker=journal.retain({key:memoryMarker.key,digest:memoryMarker.digest})}memoryMarker=marker;await guard(proof,token,marker);const result=cancel?await client.cancelCalendarCreationIntent(null,marker.key):await client.readCalendarCreationIntent(null,marker.key);await guard(proof,token,marker);return await settle(result,marker,proof,token)}catch(err){if(err.code==='confirmedStorage'&&own(token))error='confirmedStorage';else handle(err,token);return false}finally{if(own(token)){busy=false;onChange()}}
  }
 };return Object.freeze(api);
}
