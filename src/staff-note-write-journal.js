// Per-tab correlation only; never store note content or treat a nonce as authority.
const uuid=/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i,roles=['agency_admin','adjuster','assistant','accounting'];
const valid=m=>m&&Object.keys(m).sort().join(',')==='createdAt,digest,key,kind,noteId,role,v,version'&&m.v===1&&uuid.test(m.key||'')&&roles.includes(m.role)&&/^[a-f0-9]{64}$/.test(m.digest||'')&&Number.isSafeInteger(m.createdAt)&&m.createdAt>0&&m.createdAt<=Date.now()+300000&&(m.kind==='create'?m.noteId===null&&m.version===null:m.kind==='update'&&uuid.test(m.noteId||'')&&Number.isSafeInteger(m.version)&&m.version>0&&m.version<=2147483647);
export function readStaffNoteWriteJournal(context){
 const auth=context.staffAuthSession?.snapshot,a=auth?.selectedAgency,claimId=context.staffClaimsDetail?.id;
 if(auth?.mode!=='workspace-unavailable'||!a||!claimId)return{marker:null,error:null};
 try{
  if(![a.agencyId,a.membershipId,claimId].every(v=>uuid.test(v||''))||!roles.includes(a.role))throw Error();
  const storage=context.staffNoteWriteStorage??globalThis.sessionStorage,key=`ocs.staff-note-write.v1:${a.agencyId}:${a.membershipId}:${claimId}`,identity={agencyId:a.agencyId,membershipId:a.membershipId,role:a.role};
  const current=()=>context.staffAuthSession?.snapshot===auth&&auth.mode==='workspace-unavailable'&&auth.selectedAgency===a&&context.staffClaimsDetail?.id===claimId&&Object.keys(identity).every(k=>a[k]===identity[k])&&(context.staffNoteWriteStorage??globalThis.sessionStorage)===storage;
  if(!storage||!['getItem','setItem','removeItem'].every(k=>typeof storage[k]==='function'))throw Error();
  const raw=storage.getItem(key);let marker=null;if(raw!==null){if(typeof raw!=='string'||raw.length>1024)throw Error();marker=JSON.parse(raw);if(!valid(marker)||marker.role!==identity.role)throw Error();marker=Object.freeze(marker)}
  if(!current())throw Error();return{marker,error:null,storage,storageKey:key,claimId,role:identity.role,current};
 }catch{return{marker:null,error:'storage'}}
}
export const staffNoteWritePending=context=>{const s=readStaffNoteWriteJournal(context);return Boolean(s.marker||s.error)};
export function staffNoteWriteMatches(context,marker){const s=readStaffNoteWriteJournal(context);return!s.error&&Boolean(s.marker)&&JSON.stringify(s.marker)===JSON.stringify(marker)}
export async function staffNoteWriteDigest({claimId,noteId=null,version=null,fields}){const bytes=await globalThis.crypto.subtle.digest('SHA-256',new TextEncoder().encode(JSON.stringify({claimId,noteId,version,fields})));return[...new Uint8Array(bytes)].map(v=>v.toString(16).padStart(2,'0')).join('')}
export function retainStaffNoteWriteJournal(context,{key,kind,noteId=null,version=null,digest}){
 const s=readStaffNoteWriteJournal(context);if(s.error||!s.storage)throw Error('storage');
 if(s.marker){if(s.marker.key===key&&s.marker.kind===kind&&s.marker.noteId===noteId&&s.marker.version===version&&s.marker.digest===digest)return s.marker;throw Error('storage')}
 const marker={v:1,key,kind,noteId,version,digest,role:s.role,createdAt:Date.now()};if(!valid(marker))throw Error('storage');
 try{if(!s.current())throw Error();s.storage.setItem(s.storageKey,JSON.stringify(marker));if(!s.current()||!staffNoteWriteMatches(context,marker))throw Error();return Object.freeze(marker)}catch{throw Error('storage')}
}
export function retireStaffNoteWriteJournal(context,marker){const s=readStaffNoteWriteJournal(context);if(s.error||!s.storage||!staffNoteWriteMatches(context,marker))throw Error('storage');try{if(!s.current())throw Error();s.storage.removeItem(s.storageKey);if(!s.current()||s.storage.getItem(s.storageKey)!==null||!s.current())throw Error()}catch{throw Error('storage')}}
