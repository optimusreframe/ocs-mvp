import{createTaskWriteJournal}from'./task-write-journal.js';
import{closedAssetObject,clientAssetId}from'./staff-client-asset-sdk.js';
import{prepareStaffSupportCreation}from'./staff-support-creation-sdk.js';
const keys=['version','key','digest','role','createdAt','claimId'],roles=['agency_admin','adjuster','assistant','accounting'];
const failure=()=>Object.assign(Error('The saved support attempt could not be verified.'),{code:'SUPPORT_CREATE_STORAGE'});
const valid=m=>closedAssetObject(m,keys)&&m.version===1&&clientAssetId(m.key)&&typeof m.digest==='string'&&/^[a-f0-9]{64}$/.test(m.digest??'')&&roles.includes(m.role)&&Number.isSafeInteger(m.createdAt)&&m.createdAt>0&&m.createdAt<=Date.now()+300000&&(m.claimId===null||clientAssetId(m.claimId)&&m.claimId===m.claimId.toLowerCase());
// Domain adapter follows Inbox creation. The existing Task journal owns scope,
// storage identity and frame checks; it never reads or writes the Task slot here.
export function createStaffSupportCreationJournal({current=()=>true,...options}={}){
 const base=createTaskWriteJournal(options);
 function scope(){const s=base.scope();if(s.error||!current())throw failure();return{...s,storageKey:s.storageKey.replace('ocs.task-write.v1:','ocs.staff-support-create.v1:'),current:()=>current()&&s.current()}}
 function read(){try{const s=scope(),raw=s.storage.getItem(s.storageKey);let marker=null;if(raw!==null){if(typeof raw!=='string'||raw.length>768)throw failure();marker=JSON.parse(raw);if(!valid(marker))throw failure();marker=Object.freeze(marker)}if(!s.current())throw failure();return{...s,marker,error:null}}catch{return{marker:null,error:'storage'}}}
 const matches=m=>{const s=read();return!s.error&&valid(m)&&Boolean(s.marker)&&keys.every(k=>s.marker[k]===m[k])};
 return Object.freeze({read,matches,retain(input){if(!closedAssetObject(input,['key','digest','claimId']))throw failure();const s=read();if(s.error)throw failure();if(s.marker){if(['key','digest','claimId'].every(k=>s.marker[k]===input[k]))return s.marker;throw failure()}const marker=Object.freeze({version:1,...input,role:s.role,createdAt:Date.now()});if(!valid(marker))throw failure();try{if(!s.current())throw failure();s.storage.setItem(s.storageKey,JSON.stringify(marker));if(!s.current()||!matches(marker))throw failure();return marker}catch{throw failure()}},retire(marker){const s=read();if(s.error||!matches(marker))throw failure();try{if(!s.current())throw failure();s.storage.removeItem(s.storageKey);if(!s.current()||s.storage.getItem(s.storageKey)!==null||!s.current())throw failure()}catch{throw failure()}}});
}
export async function staffSupportCreationDigest(fields,{current=()=>true}={}){const payload=prepareStaffSupportCreation(fields);if(!current())throw failure();const bytes=await globalThis.crypto.subtle.digest('SHA-256',new TextEncoder().encode(JSON.stringify({domain:'ocs.staff-support-create.v1',payload})));if(!current())throw failure();return[...new Uint8Array(bytes)].map(v=>v.toString(16).padStart(2,'0')).join('');}
