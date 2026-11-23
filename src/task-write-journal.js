import{closedTaskWriteObject,taskWriteIdentity}from'./task-write-intent-sdk.js';
// One unresolved noncreation Task command per tab/member, shared by Inbox and Claim.
const uuid=/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i,roles=['agency_admin','adjuster','assistant','accounting'];
const keys=['v','key','kind','taskId','itemId','version','digest','role','createdAt'];
const failure=()=>Object.assign(Error('The pending Task command could not be verified.'),{code:'TASK_WRITE_STORAGE_UNAVAILABLE'});
function valid(marker){
 if(!closedTaskWriteObject(marker,keys)||marker.v!==1||!uuid.test(marker.key||'')||!roles.includes(marker.role)||typeof marker.digest!=='string'||!/^[a-f0-9]{64}$/.test(marker.digest)||!Number.isSafeInteger(marker.createdAt)||marker.createdAt<1||marker.createdAt>Date.now()+300000)return false;
 try{const id=taskWriteIdentity(marker.taskId,{kind:marker.kind,version:marker.version,itemId:marker.itemId});return Object.entries(id).every(([k,v])=>marker[k]===v)}catch{return false}
}
export function createTaskWriteJournal({getContext,getStorage=()=>globalThis.sessionStorage}={}){
 if(typeof getContext!=='function'||typeof getStorage!=='function')throw TypeError('A current Task journal context is required.');
 function scope(){try{
  const auth=getContext(),a=auth?.selectedAgency,storage=getStorage();if(auth?.mode!=='workspace-unavailable'||!a||![a.agencyId,a.membershipId].every(v=>typeof v==='string'&&uuid.test(v))||!roles.includes(a.role)||!storage||!['getItem','setItem','removeItem'].every(k=>typeof storage[k]==='function'))throw failure();
  const identity={agencyId:a.agencyId,membershipId:a.membershipId,role:a.role},storageKey='ocs.task-write.v1:'+a.agencyId.toLowerCase()+':'+a.membershipId.toLowerCase();
  const current=()=>getContext()===auth&&auth.mode==='workspace-unavailable'&&auth.selectedAgency===a&&Object.entries(identity).every(([k,v])=>a[k]===v)&&getStorage()===storage;
  if(!current())throw failure();return{error:null,storage,storageKey,role:identity.role,current};
 }catch{return{error:'TASK_WRITE_STORAGE_UNAVAILABLE'}}}
 function read(){try{const s=scope();if(s.error)throw failure();const{storage,storageKey,role,current}=s;
  const raw=storage.getItem(storageKey);let marker=null;if(raw!==null){if(typeof raw!=='string'||raw.length>1024)throw failure();marker=JSON.parse(raw);if(!valid(marker)||marker.role!==role)throw failure();marker=Object.freeze(marker)}if(!current())throw failure();return{marker,error:null,storage,storageKey,role,current};
 }catch{return{marker:null,error:'TASK_WRITE_STORAGE_UNAVAILABLE'}}}
 function matches(marker){const s=read();return!s.error&&Boolean(s.marker)&&valid(marker)&&keys.every(k=>s.marker[k]===marker[k])}
 function retain(input){
  if(!closedTaskWriteObject(input,['key','taskId','kind','itemId','version','digest']))throw failure();const s=read();if(s.error)throw failure();const marker={v:1,...input,role:s.role,createdAt:Date.now()};if(!valid(marker))throw failure();
  if(s.marker){if(['key','taskId','kind','itemId','version','digest'].every(k=>s.marker[k]===input[k]))return s.marker;throw failure()}
  try{if(!s.current())throw failure();s.storage.setItem(s.storageKey,JSON.stringify(marker));if(!s.current()||!matches(marker))throw failure();return Object.freeze(marker)}catch{throw failure()}
 }
 function retire(marker){const s=read();if(s.error||!matches(marker))throw failure();try{if(!s.current())throw failure();s.storage.removeItem(s.storageKey);if(!s.current()||s.storage.getItem(s.storageKey)!==null||!s.current())throw failure()}catch{throw failure()}}
 return Object.freeze({scope,read,matches,retain,retire,pending:()=>{const s=read();return Boolean(s.error||s.marker)}});
}
export async function taskWriteFieldsDigest(taskId,input,fields,{current=()=>true}={}){
 const identity=taskWriteIdentity(taskId,input),allowed=identity.kind==='reopen'?['reason']:identity.kind==='update'?['title','assigneeMembershipId','dueAt','priority','status','checklistRequired']:['title','isRequired','isCompleted','sortOrder','status'];
 if(!closedTaskWriteObject(fields,[],{optional:allowed})||Object.keys(fields).length===0||typeof current!=='function')throw TypeError('Invalid Task command fingerprint fields.');
 for(const [k,v]of Object.entries(fields)){
  const ok=k==='title'||k==='reason'?typeof v==='string'&&v.trim().length>0&&v.length<=(k==='reason'?500:200):k==='assigneeMembershipId'?typeof v==='string'&&uuid.test(v):k==='dueAt'?v===null||typeof v==='string'&&v.length<=40&&/^\d{4}-\d{2}-\d{2}T/.test(v)&&Number.isFinite(Date.parse(v)):k==='priority'?['low','normal','high','urgent'].includes(v):k==='status'?(identity.kind==='update'?['open','in_progress','blocked','done','cancelled']:['active','archived']).includes(v):k==='sortOrder'?Number.isSafeInteger(v)&&v>=0&&v<=10000:typeof v==='boolean';if(!ok)throw TypeError('Invalid Task command fingerprint fields.');
 }
 const captured=Object.fromEntries(Object.keys(fields).sort().map(k=>[k,fields[k]]));const check=()=>{if(!current())throw Object.assign(Error('Task command context changed.'),{code:'TASK_WRITE_CONTEXT_CHANGED',status:409})};check();const bytes=await globalThis.crypto.subtle.digest('SHA-256',new TextEncoder().encode(JSON.stringify({domain:'ocs.task-write.v1',...identity,fields:captured})));check();return[...new Uint8Array(bytes)].map(v=>v.toString(16).padStart(2,'0')).join('');
}
