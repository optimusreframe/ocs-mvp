import {createCalendarCommandJournal} from './calendar-command-journal.js';
import {createCalendarCommandRecovery} from './calendar-command-recovery.js';
import {calendarWriteIdentity} from './calendar-write-intent-sdk.js';
import {calendarDateTimeInput,calendarInputToUtc} from './calendar-time.js';
import {calendarEventIntervalFields} from './calendar-mutation-attempt.js';
const names=['title','description','eventType','startsAt','endsAt','location'];
const fail=code=>Object.assign(Error(code),{code});
export function createAgencyCalendarCommands({client,getContext,getStorage,current,canRead,canWrite,captureAuthority,checkAuthority,peerPending=()=>false,onChange=()=>{},onError=()=>{},onResolved=async()=>{}}){
 const journal=createCalendarCommandJournal({getContext,getStorage,isCurrent:current});
 let epoch=0,busy=false,draft=null,review=null,target=null,action=null,error='',message='',memory=null;
 const own=token=>current()&&epoch===token,ready=()=>current()&&canRead()&&canWrite();
 const privateClear=()=>{draft=null;review=null;target=null;action=null};
 function inspect(){const s=journal.read();return{...s,pending:Boolean(s.marker||memory),mismatch:Boolean(memory&&s.marker&&Object.keys(memory).some(k=>s.marker[k]!==memory[k]))}}
 async function guard(proof,token,marker=null){if(!own(token)||!ready()||!proof||!await checkAuthority(proof,{write:true})||!own(token)||!ready()||peerPending())throw fail('changed');if(marker&&!journal.matches(marker))throw fail('storage')}
 function sameSource(record,expected,selected){return record?.id===expected.eventId&&record.claimId===expected.claimId&&record.version===expected.version&&record.status==='scheduled'&&(selected!=='complete'||record.eventType==='reminder')}
 async function fresh(expected,selected,proof,token,marker=null){await guard(proof,token,marker);const record=await client.readCalendarEvent(expected.claimId,expected.eventId);await guard(proof,token,marker);if(!sameSource(record,expected,selected))throw fail('changed');return record}
 function fields(value,record,zone){if(!value||names.some(k=>typeof value[k]!=='string')||!value.title.trim()||value.title.trim().length>200||value.description.length>2000||value.location.length>300||!['appointment','inspection','call','meeting','reminder'].includes(value.eventType))throw fail('invalid');try{return Object.freeze({title:value.title.trim(),description:value.description,eventType:value.eventType,location:value.location,...calendarEventIntervalFields({editing:record,startsValue:value.startsAt,endsValue:value.endsAt,format:v=>calendarDateTimeInput(v,zone),parse:v=>calendarInputToUtc(v,zone)})})}catch{throw fail('invalid')}}
 function handle(err,token,known=false){if(!own(token))return;if(inspect().pending||!ready()||err.code==='changed')privateClear();error=known?'confirmedRead':err.code==='invalid'?'invalid':err.code==='changed'?'changed':err.code==='storage'||err.code==='CALENDAR_COMMAND_STORAGE'?'storage':inspect().pending?'unconfirmed':'readError';onError(err)}
 const recovery=createCalendarCommandRecovery({client,getContext,getStorage,current,canRead,canWrite,captureAuthority,checkAuthority,onChange,onError,
  async onResolved(record){memory=null;privateClear();error='';message='committed';await onResolved(record)}
 });
 const api={
  reset(){epoch++;busy=false;privateClear();error='';message='';recovery.reset()},
  blocksCreation(){const s=inspect();return Boolean(draft||review||busy||s.pending||s.error)},
  view(){if(!ready()&&(draft||review))privateClear();const s=inspect(),r=recovery.view();return{busy:busy||r.busy,pending:s.pending,storageError:Boolean(s.error||s.mismatch),canBegin:ready()&&!busy&&!r.busy&&!s.pending&&!s.error&&!draft&&!review&&!peerPending(),
   canRecover:current()&&canRead()&&!busy&&!r.busy&&s.pending&&!s.error&&!s.mismatch,canFence:ready()&&!busy&&!r.busy&&s.pending&&!s.error&&!s.mismatch,
   draft:draft?{...draft}:null,review:review?{action:review.action,record:{...review.record},fields:{...review.fields},timeZone:review.proof.civil.timeZone}:null,
   message:canRead()?(message||r.message):'',error:canRead()?(error||r.error):''}},
  async begin(selected,record){if(!['edit','complete','cancel'].includes(selected)||!api.view().canBegin||peerPending())return false;let expected;try{expected=calendarWriteIdentity(record?.id,record?.claimId,{kind:selected==='cancel'?'cancel':'update',version:record?.version})}catch{return false}
   const token=++epoch;recovery.reset();busy=true;error='';message='';onChange();try{const proof=captureAuthority(),source=await fresh(expected,selected,proof,token);target=Object.freeze({...source});action=selected;
    if(selected==='edit')draft={title:source.title,description:source.description??'',eventType:source.eventType,startsAt:calendarDateTimeInput(source.startsAt,proof.civil.timeZone),endsAt:calendarDateTimeInput(source.endsAt,proof.civil.timeZone),location:source.location??''};
    else review={action:selected,record:source,identity:expected,fields:selected==='complete'?Object.freeze({status:'completed'}):Object.freeze({}),proof};return true;
   }catch(err){handle(err,token);return false}finally{if(own(token)){busy=false;onChange()}}
  },
  draft(value){if(!ready()||busy||!draft||review||!value||Object.keys(value).some(k=>!names.includes(k)||typeof value[k]!=='string'))return false;draft={...draft,...value};return true},
  dismiss(){if(busy||recovery.view().busy)return false;epoch++;privateClear();error='';message='';recovery.reset();onChange();return true},
  edit(){if(!ready()||busy||!review||review.action!=='edit'||inspect().pending)return false;epoch++;review=null;error='';onChange();return true},
  async prepare(){if(!ready()||busy||!draft||review||inspect().pending||peerPending())return false;const token=++epoch;busy=true;error='';onChange();try{const proof=captureAuthority(),identity=calendarWriteIdentity(target.id,target.claimId,{kind:'update',version:target.version}),source=await fresh(identity,'edit',proof,token),payload=fields(draft,source,proof.civil.timeZone);review={action:'edit',record:source,identity,fields:payload,proof};return true}catch(err){handle(err,token);return false}finally{if(own(token)){busy=false;onChange()}}},
  async confirm(){const s=inspect();if(!ready()||busy||!review||s.pending||s.error||peerPending())return false;const selected=review,token=++epoch;let known=false;busy=true;error='';message='';onChange();
   try{await fresh(selected.identity,selected.action,selected.proof,token);const bytes=await crypto.subtle.digest('SHA-256',new TextEncoder().encode(JSON.stringify({identity:selected.identity,action:selected.action,fields:selected.fields})));await guard(selected.proof,token);
    memory={...selected.identity,key:crypto.randomUUID(),digest:[...new Uint8Array(bytes)].map(v=>v.toString(16).padStart(2,'0')).join('')};const marker=journal.retain(memory);await guard(selected.proof,token,marker);
    const outcome=await client.readCalendarWriteIntent(marker.claimId,marker.eventId,{kind:marker.kind,version:marker.version},marker.key,()=>own(token)&&ready());await guard(selected.proof,token,marker);
    if(outcome.state!=='unknown'){privateClear();busy=false;return await api.recover()}
    if(outcome.eventId!==marker.eventId||outcome.claimId!==marker.claimId||outcome.kind!==marker.kind||outcome.version!==marker.version||outcome.recordId!==null)throw fail('invalidResult');
    await fresh(selected.identity,selected.action,selected.proof,token,marker);
    if(selected.action==='cancel')await client.cancelCalendarEvent(marker.claimId,marker.eventId,marker.version,marker.key);
    else if(selected.action==='complete')await client.completeCalendarReminder(marker.claimId,marker.eventId,marker.version,marker.key);
    else await client.updateCalendarEvent(marker.claimId,marker.eventId,marker.version,selected.fields,marker.key);
    known=true;await guard(selected.proof,token,marker);privateClear();busy=false;return await api.recover();
   }catch(err){handle(err,token,known);return false}finally{if(own(token)){busy=false;onChange()}}
  },
  async recover({cancel=false}={}){if(typeof cancel!=='boolean'||!api.view()[cancel?'canFence':'canRecover'])return false;const token=++epoch;busy=true;privateClear();error='';message='';onChange();try{const s=inspect();if(s.error||s.mismatch)throw fail('storage');if(!s.marker){if(!memory)throw fail('storage');const proof=captureAuthority();if(!own(token)||!proof||!await checkAuthority(proof,{write:cancel})||!own(token))throw fail('changed');journal.retain(memory)}busy=false;const result=await recovery.recover({cancel});if(!own(token))return false;if(result){memory=null;message=recovery.view().message}return result}catch(err){handle(err,token);return false}finally{if(own(token)){busy=false;onChange()}}}
 };
 return Object.freeze(api);
}
