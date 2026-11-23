import {createTaskWriteJournal} from './task-write-journal.js';
import {closedAssetObject} from './staff-client-asset-sdk.js';
import {familyReviewCommand} from './staff-document-family-review-sdk.js';
const keys=['v','key','kind','documentId','requestId','evidenceId','proposalFingerprint','result','role','createdAt'];
const failure=()=>Object.assign(Error('The saved family review attempt could not be verified.'),{code:'FAMILY_REVIEW_STORAGE'});
const exact=(v,k)=>closedAssetObject(v,k)&&Reflect.ownKeys(v).every(x=>Object.getOwnPropertyDescriptor(v,x).enumerable);
function valid(m){try{if(!exact(m,keys)||m.v!==1||m.role!=='agency_admin'||!Number.isSafeInteger(m.createdAt)||m.createdAt<1||m.createdAt>Date.now()+300000)return false;const c=familyMarkerCommand(m);return c.documentId===m.documentId&&c.requestId===m.requestId&&c.evidenceId===m.evidenceId&&(m.kind==='request'?m.key===m.requestId&&m.result===null:c.decisionId===m.key);}catch{return false;}}
export function familyMarkerCommand(m){return familyReviewCommand(m.documentId,m.kind,m.kind==='request'?{requestId:m.requestId,evidenceId:m.evidenceId,proposalFingerprint:m.proposalFingerprint}:{requestId:m.requestId,decisionId:m.key,evidenceId:m.evidenceId,proposalFingerprint:m.proposalFingerprint,result:m.result});}
export function createStaffDocumentFamilyReviewJournal({current=()=>false,...options}={}){
 const base=createTaskWriteJournal(options);
 function scope(){try{const s=base.scope();if(s.error||s.role!=='agency_admin'||current()!==true)throw failure();return {...s,storageKey:s.storageKey.replace('ocs.task-write.v1:','ocs.family-review.v1:'),current:()=>current()===true&&s.current()};}catch{return {error:'FAMILY_REVIEW_STORAGE'};}}
 function read(){try{const s=scope();if(s.error)throw failure();const raw=s.storage.getItem(s.storageKey);let marker=null;if(raw!==null){if(typeof raw!=='string'||raw.length>1024)throw failure();marker=JSON.parse(raw);if(!valid(marker))throw failure();marker=Object.freeze(marker);}if(!s.current())throw failure();return {...s,marker,error:null};}catch{return {marker:null,error:'FAMILY_REVIEW_STORAGE'};}}
 const matches=m=>{const s=read();return !s.error&&valid(m)&&Boolean(s.marker)&&keys.every(k=>m[k]===s.marker[k]);};
 return Object.freeze({scope,read,matches,
  retain(command){
   const expected=command?.kind==='request'?['documentId','kind','requestId','evidenceId','proposalFingerprint']:['documentId','kind','requestId','decisionId','result','evidenceId','proposalFingerprint'];if(!exact(command,expected))throw failure();let c;try{c=familyReviewCommand(command.documentId,command.kind,Object.fromEntries(expected.filter(k=>!['documentId','kind'].includes(k)).map(k=>[k,command[k]])));}catch{throw failure();}
   const s=read();if(s.error)throw failure();const data={key:c.kind==='request'?c.requestId:c.decisionId,kind:c.kind,documentId:c.documentId,requestId:c.requestId,evidenceId:c.evidenceId,proposalFingerprint:c.proposalFingerprint,result:c.kind==='request'?null:c.result};
   if(s.marker){if(Object.keys(data).every(k=>s.marker[k]===data[k]))return s.marker;throw failure();}
   const marker=Object.freeze({v:1,...data,role:s.role,createdAt:Date.now()});if(!valid(marker))throw failure();try{if(!s.current())throw failure();s.storage.setItem(s.storageKey,JSON.stringify(marker));if(!s.current()||!matches(marker))throw failure();return marker;}catch{throw failure();}
  },
  retire(marker){const s=read();if(s.error||!matches(marker))throw failure();try{if(!s.current())throw failure();s.storage.removeItem(s.storageKey);if(!s.current()||s.storage.getItem(s.storageKey)!==null||!s.current())throw failure();}catch{throw failure();}},
 });
}
