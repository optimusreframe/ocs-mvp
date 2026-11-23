import {createTaskWriteJournal} from './task-write-journal.js';
import {closedAssetObject} from './staff-client-asset-sdk.js';
import {familyConsentCommand} from './staff-document-family-consent-sdk.js';
const fields=['commandKind','commandId','requestId','planId','terminalFactId','blobPolicyApprovalId','metadataPolicyApprovalId','termsFingerprint','result'];
const keys=['v','key','kind','documentId',...fields,'role','createdAt'];
const failure=()=>Object.assign(Error('The saved family consent attempt could not be verified.'),{code:'FAMILY_CONSENT_STORAGE'});
const exact=(v,k)=>closedAssetObject(v,k)&&Reflect.ownKeys(v).every(x=>Object.getOwnPropertyDescriptor(v,x).enumerable);
function valid(m){try{if(!exact(m,keys)||m.v!==1||m.role!=='agency_admin'||!Number.isSafeInteger(m.createdAt)||m.createdAt<1||m.createdAt>Date.now()+300000)return false;const c=familyConsentMarkerCommand(m);return c.documentId===m.documentId&&c.commandId===m.key&&c.commandKind===m.kind&&fields.every(k=>c[k]===m[k]);}catch{return false;}}
export function familyConsentMarkerCommand(m){return familyConsentCommand(m.documentId,Object.fromEntries(fields.map(k=>[k,m[k]])));}
export function createStaffDocumentFamilyConsentJournal({current=()=>false,...options}={}){
 const base=createTaskWriteJournal(options);
 function scope(){try{const s=base.scope();if(s.error||s.role!=='agency_admin'||current()!==true)throw failure();return {...s,storageKey:s.storageKey.replace('ocs.task-write.v1:','ocs.family-consent.v1:'),current:()=>current()===true&&s.current()};}catch{return {error:'FAMILY_CONSENT_STORAGE'};}}
 function read(){try{const s=scope();if(s.error)throw failure();const raw=s.storage.getItem(s.storageKey);let marker=null;if(raw!==null){if(typeof raw!=='string'||raw.length>2048)throw failure();marker=JSON.parse(raw);if(!valid(marker))throw failure();marker=Object.freeze(marker);}if(!s.current())throw failure();return {...s,marker,error:null};}catch{return {marker:null,error:'FAMILY_CONSENT_STORAGE'};}}
 const matches=m=>{const s=read();return !s.error&&valid(m)&&Boolean(s.marker)&&keys.every(k=>m[k]===s.marker[k]);};
 return Object.freeze({scope,read,matches,
  retain(command){
   if(!exact(command,['documentId',...fields]))throw failure();let c;try{c=familyConsentCommand(command.documentId,Object.fromEntries(fields.map(k=>[k,command[k]])));}catch{throw failure();}
   const s=read();if(s.error)throw failure();const data={...c,key:c.commandId,kind:c.commandKind};
   if(s.marker){if(Object.keys(data).every(k=>s.marker[k]===data[k]))return s.marker;throw failure();}
   const marker=Object.freeze({v:1,...data,role:s.role,createdAt:Date.now()});if(!valid(marker))throw failure();try{if(!s.current())throw failure();s.storage.setItem(s.storageKey,JSON.stringify(marker));if(!s.current()||!matches(marker))throw failure();return marker;}catch{throw failure();}
  },
  retire(marker){const s=read();if(s.error||!matches(marker))throw failure();try{if(!s.current())throw failure();s.storage.removeItem(s.storageKey);if(!s.current()||s.storage.getItem(s.storageKey)!==null||!s.current())throw failure();}catch{throw failure();}},
 });
}
