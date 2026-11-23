// Per-tab opaque operation correlation, never credentials or private Task fields.
const UUID=/^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
export const taskCreationStorageError='No se pudo verificar el intento guardado. La creación permanece bloqueada.';
export function readTaskCreationJournal(context){
 const auth=context.staffAuthSession?.snapshot,a=auth?.selectedAgency,claimId=context.staffClaimsDetail?.id;
 if(auth?.mode!=='workspace-unavailable'||!claimId||!a)return {marker:null,error:null};
 try{
  if(![a.agencyId,a.membershipId,claimId].every(value=>UUID.test(value||'')))throw Error();
  const key=`ocs.staff-task-intent.v1:${a.agencyId}:${a.membershipId}:${claimId}`,storage=context.staffTaskCreationStorage??globalThis.sessionStorage;
  if(!storage||typeof storage.getItem!=='function')throw Error();
  const raw=storage.getItem(key);let marker=null;
  if(raw!==null){if(raw.length>512)throw Error();marker=JSON.parse(raw);if(!marker||Object.keys(marker).sort().join(',')!=='createdAt,digest,key,role,version'||marker.version!==1||!UUID.test(marker.key||'')||!/^[a-f0-9]{64}$/.test(marker.digest||'')||!['agency_admin','adjuster','assistant','accounting'].includes(marker.role)||!Number.isSafeInteger(marker.createdAt)||marker.createdAt<1||marker.createdAt>Date.now()+300000)throw Error();marker=Object.freeze(marker);}
  return {marker,error:null,storage,storageKey:key,role:a.role??a.roleLabel};
 }catch{return {marker:null,error:taskCreationStorageError};}
}
export const staffTaskCreationPending=context=>{const state=readTaskCreationJournal(context);return Boolean(state.marker||state.error);};
export async function taskCreationFieldsDigest(fields){return [...new Uint8Array(await globalThis.crypto.subtle.digest('SHA-256',new TextEncoder().encode(JSON.stringify({title:fields.title,assigneeMembershipId:fields.assigneeMembershipId,dueAt:fields.dueAt,priority:fields.priority,checklistRequired:fields.checklistRequired}))))].map(byte=>byte.toString(16).padStart(2,'0')).join('');}
export function retainTaskCreationJournal(context,key,digest){
 const state=readTaskCreationJournal(context);if(state.error||!state.storage)throw Error(taskCreationStorageError);
 if(state.marker){if(state.marker.key!==key||state.marker.digest!==digest)throw Error('Los campos no coinciden con el intento pendiente. Reintroduce los mismos datos o cancela el intento.');return state.marker;}
 const marker={version:1,key,digest,role:state.role,createdAt:Date.now()};
 try{state.storage.setItem(state.storageKey,JSON.stringify(marker));const read=readTaskCreationJournal(context);if(read.error||JSON.stringify(read.marker)!==JSON.stringify(marker))throw Error();return read.marker;}catch{throw Error(taskCreationStorageError);}
}
export function retireTaskCreationJournal(context,key){
 const state=readTaskCreationJournal(context);if(state.error||!state.storage||state.marker?.key!==key)throw Error(taskCreationStorageError);
 try{state.storage.removeItem(state.storageKey);if(state.storage.getItem(state.storageKey)!==null)throw Error();}catch{throw Error(taskCreationStorageError);}
}
