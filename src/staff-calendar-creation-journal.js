import {calendarCommandStorageKey} from './calendar-command-journal.js';
// Per-tab opaque correlation only. Private Calendar fields never enter storage.
const UUID=/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const roles=['agency_admin','adjuster','assistant','accounting'];
export const calendarCreationStorageError='No se pudo verificar el intento de cita guardado. La creación permanece bloqueada.';
export function readCalendarCreationJournal(context){
 const auth=context.staffAuthSession?.snapshot,a=auth?.selectedAgency,claimId=context.staffClaimsDetail?.id;
 if(auth?.mode!=='workspace-unavailable'||!a||!claimId)return {marker:null,error:null};
 try{
  if(![a.agencyId,a.membershipId,claimId].every(value=>UUID.test(value||''))||!roles.includes(a.role))throw Error();
  const identity={agencyId:a.agencyId,membershipId:a.membershipId,role:a.role},storage=context.staffCalendarCreationStorage??globalThis.sessionStorage,storageKey=`ocs.staff-calendar-intent.v1:${a.agencyId}:${a.membershipId}:${claimId}`;
  const current=()=>context.staffAuthSession?.snapshot===auth&&auth.mode==='workspace-unavailable'&&auth.selectedAgency===a&&context.staffClaimsDetail?.id===claimId&&Object.keys(identity).every(k=>a[k]===identity[k])&&(context.staffCalendarCreationStorage??globalThis.sessionStorage)===storage;
  if(!storage||typeof storage.getItem!=='function'||typeof storage.setItem!=='function'||typeof storage.removeItem!=='function')throw Error();
  const raw=storage.getItem(storageKey);let marker=null;
  if(raw!==null){
   if(typeof raw!=='string'||raw.length>512)throw Error();marker=JSON.parse(raw);
   if(!marker||Object.keys(marker).sort().join(',')!=='createdAt,digest,key,role,version'||marker.version!==1||!UUID.test(marker.key||'')||!/^[a-f0-9]{64}$/.test(marker.digest||'')||!roles.includes(marker.role)||!Number.isSafeInteger(marker.createdAt)||marker.createdAt<1||marker.createdAt>Date.now()+300000)throw Error();
   marker=Object.freeze(marker);
  }
  if(!current())throw Error();
  const blocked=storage.getItem(calendarCommandStorageKey(a.agencyId,a.membershipId))!==null;if(!current())throw Error();
  return {marker,blocked,error:null,storage,storageKey,role:identity.role,current};
 }catch{return {marker:null,error:calendarCreationStorageError};}
}
export const staffCalendarCreationPending=context=>{const s=readCalendarCreationJournal(context);return Boolean(s.marker||s.blocked||s.error);};
export async function calendarCreationFieldsDigest(fields){
 // Hash only the exact captured payload fields; neither the body nor form values
 // are persisted. Digests are correlation, never authority or proof of absence.
 const bytes=await globalThis.crypto.subtle.digest('SHA-256',new TextEncoder().encode(JSON.stringify({title:fields.title,eventType:fields.eventType,startsAt:fields.startsAt,endsAt:fields.endsAt,description:fields.description,location:fields.location})));
 return [...new Uint8Array(bytes)].map(value=>value.toString(16).padStart(2,'0')).join('');
}
export function retainCalendarCreationJournal(context,key,digest){
 const s=readCalendarCreationJournal(context);if(s.error||!s.storage||!UUID.test(key||'')||!/^[a-f0-9]{64}$/.test(digest||''))throw Error(calendarCreationStorageError);
 if(s.marker){if(s.marker.key!==key||s.marker.digest!==digest)throw Error('El intento de cita pendiente no coincide. Consulta su resultado o cancela el intento.');return s.marker;}
 if(s.blocked)throw Error(calendarCreationStorageError);
 const marker={version:1,key,digest,role:s.role,createdAt:Date.now()};
 try{if(!s.current())throw Error();s.storage.setItem(s.storageKey,JSON.stringify(marker));if(!s.current())throw Error();const read=readCalendarCreationJournal(context);if(read.error||read.storageKey!==s.storageKey||!s.current()||JSON.stringify(read.marker)!==JSON.stringify(marker))throw Error();return Object.freeze(marker);}catch{throw Error(calendarCreationStorageError);}
}
export function retireCalendarCreationJournal(context,key){
 const s=readCalendarCreationJournal(context);if(s.error||!s.storage||s.marker?.key!==key)throw Error(calendarCreationStorageError);
 try{if(!s.current())throw Error();s.storage.removeItem(s.storageKey);if(!s.current()||s.storage.getItem(s.storageKey)!==null||!s.current())throw Error();}catch{throw Error(calendarCreationStorageError);}
}
