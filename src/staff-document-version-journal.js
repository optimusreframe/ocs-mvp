import {createTaskWriteJournal} from './task-write-journal.js';
import {closedAssetObject,clientAssetId} from './staff-client-asset-sdk.js';
const keys=['v','key','digest','role','createdAt','claimId','documentId'];
const roles=['agency_admin','adjuster','assistant','accounting'];
const failure=()=>Object.assign(Error('The saved version attempt could not be verified.'),{code:'DOCUMENT_VERSION_STORAGE'});
const id=v=>clientAssetId(v)&&v===v.toLowerCase();
const valid=m=>closedAssetObject(m,keys)&&m.v===1&&id(m.key)&&id(m.claimId)&&id(m.documentId)&&typeof m.digest==='string'&&/^[a-f0-9]{64}$/.test(m.digest)&&roles.includes(m.role)&&Number.isSafeInteger(m.createdAt)&&m.createdAt>0&&m.createdAt<=Date.now()+300000;
export function createStaffDocumentVersionJournal({current=()=>false,...options}={}){
 const base=createTaskWriteJournal(options);
 function scope(){const s=base.scope();if(s.error||current()!==true)throw failure();return {...s,storageKey:s.storageKey.replace('ocs.task-write.v1:','ocs.staff-document-version.v1:'),current:()=>current()===true&&s.current()};}
 function read(){try{const s=scope(),raw=s.storage.getItem(s.storageKey);let marker=null;if(raw!==null){if(typeof raw!=='string'||raw.length>768)throw failure();marker=JSON.parse(raw);if(!valid(marker)||marker.role!==s.role)throw failure();marker=Object.freeze(marker);}if(!s.current())throw failure();return {...s,marker,error:null};}catch{return {marker:null,error:'storage'};}}
 const matches=m=>{const s=read();return !s.error&&valid(m)&&Boolean(s.marker)&&keys.every(k=>s.marker[k]===m[k]);};
 return Object.freeze({scope,read,matches,retain(input){if(!closedAssetObject(input,['key','digest','claimId','documentId']))throw failure();const s=read();if(s.error)throw failure();if(s.marker){if(['key','digest','claimId','documentId'].every(k=>s.marker[k]===input[k]))return s.marker;throw failure();}const marker=Object.freeze({v:1,...input,role:s.role,createdAt:Date.now()});if(!valid(marker))throw failure();try{if(!s.current())throw failure();s.storage.setItem(s.storageKey,JSON.stringify(marker));if(!s.current()||!matches(marker))throw failure();return marker;}catch{throw failure();}},retire(marker){const s=read();if(s.error||!matches(marker))throw failure();try{if(!s.current())throw failure();s.storage.removeItem(s.storageKey);if(!s.current()||s.storage.getItem(s.storageKey)!==null||!s.current())throw failure();}catch{throw failure();}}});
}
