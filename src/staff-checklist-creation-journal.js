// One unresolved step per Claim/tab. The Task UUID locates a result outside the
// currently loaded Task page; no title, payload or credential is persisted.
const UUID=/^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
export const checklistCreationStorageError='No se pudo verificar el intento de paso guardado. La creación permanece bloqueada.';
export function readChecklistCreationJournal(context){
 const auth=context.staffAuthSession?.snapshot,a=auth?.selectedAgency,claimId=context.staffClaimsDetail?.id;
 if(auth?.mode!=='workspace-unavailable'||!claimId||!a)return{marker:null,error:null};
 try{
  if(![a.agencyId,a.membershipId,claimId].every(value=>UUID.test(value||'')))throw Error();
  const storage=context.staffChecklistCreationStorage??context.staffTaskCreationStorage??globalThis.sessionStorage,storageKey=`ocs.staff-checklist-intent.v1:${a.agencyId}:${a.membershipId}:${claimId}`;
  if(!storage||typeof storage.getItem!=='function')throw Error();
  const raw=storage.getItem(storageKey);let marker=null;
  if(raw!==null){if(raw.length>600)throw Error();marker=JSON.parse(raw);if(!marker||Object.keys(marker).sort().join(',')!=='createdAt,digest,key,role,taskId,version'||marker.version!==1||![marker.key,marker.taskId].every(v=>UUID.test(v||''))||!/^[a-f0-9]{64}$/.test(marker.digest||'')||!['agency_admin','adjuster','assistant','accounting'].includes(marker.role)||!Number.isSafeInteger(marker.createdAt)||marker.createdAt<1||marker.createdAt>Date.now()+300000)throw Error();marker=Object.freeze(marker);}
  return{marker,error:null,storage,storageKey,role:a.role??a.roleLabel};
 }catch{return{marker:null,error:checklistCreationStorageError};}
}
export const staffChecklistCreationPending=context=>{const state=readChecklistCreationJournal(context);return Boolean(state.marker||state.error);};
export async function checklistCreationFieldsDigest(fields){return[...new Uint8Array(await globalThis.crypto.subtle.digest('SHA-256',new TextEncoder().encode(JSON.stringify({title:fields.title,isRequired:fields.isRequired}))))].map(v=>v.toString(16).padStart(2,'0')).join('');}
export function retainChecklistCreationJournal(context,taskId,key,digest){
 const state=readChecklistCreationJournal(context);if(state.error||!state.storage)throw Error(checklistCreationStorageError);
 if(state.marker){if(state.marker.taskId!==taskId||state.marker.key!==key||state.marker.digest!==digest)throw Error('Los campos no coinciden con el paso pendiente. Reintroduce los mismos datos o cancela el intento.');return state.marker;}
 const marker={version:1,taskId,key,digest,role:state.role,createdAt:Date.now()};
 try{state.storage.setItem(state.storageKey,JSON.stringify(marker));const read=readChecklistCreationJournal(context);if(read.error||JSON.stringify(read.marker)!==JSON.stringify(marker))throw Error();return read.marker;}catch{throw Error(checklistCreationStorageError);}
}
export function retireChecklistCreationJournal(context,key){
 const state=readChecklistCreationJournal(context);if(state.error||!state.storage||state.marker?.key!==key)throw Error(checklistCreationStorageError);
 try{state.storage.removeItem(state.storageKey);if(state.storage.getItem(state.storageKey)!==null)throw Error();}catch{throw Error(checklistCreationStorageError);}
}
