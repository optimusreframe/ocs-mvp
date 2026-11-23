import{createTaskWriteJournal}from'./task-write-journal.js';
import{closedAssetObject,clientAssetId}from'./staff-client-asset-sdk.js';
const keys=['version','key','digest','role','createdAt','claimId'],roles=['agency_admin','adjuster','assistant','accounting'];
const failure=()=>Object.assign(Error('The saved document attempt could not be verified.'),{code:'DOCUMENT_CREATE_STORAGE'});
const valid=m=>closedAssetObject(m,keys)&&m.version===1&&clientAssetId(m.key)&&typeof m.digest==='string'&&/^[a-f0-9]{64}$/.test(m.digest??'')&&roles.includes(m.role)&&Number.isSafeInteger(m.createdAt)&&m.createdAt>0&&m.createdAt<=Date.now()+300000&&clientAssetId(m.claimId)&&m.claimId===m.claimId.toLowerCase();
// Domain adapter follows Inbox creation. The existing Task journal owns scope,
// storage identity and frame checks; it never reads or writes the Task slot here.
export function createStaffDocumentCreationJournal({current=()=>true,...options}={}){
 const base=createTaskWriteJournal(options);
 function scope(){const s=base.scope();if(s.error||!current())throw failure();return{...s,storageKey:s.storageKey.replace('ocs.task-write.v1:','ocs.staff-document-create.v1:'),current:()=>current()&&s.current()}}
 function read(){try{const s=scope(),raw=s.storage.getItem(s.storageKey);let marker=null;if(raw!==null){if(typeof raw!=='string'||raw.length>768)throw failure();marker=JSON.parse(raw);if(!valid(marker))throw failure();marker=Object.freeze(marker)}if(!s.current())throw failure();return{...s,marker,error:null}}catch{return{marker:null,error:'storage'}}}
 const matches=m=>{const s=read();return!s.error&&valid(m)&&Boolean(s.marker)&&keys.every(k=>s.marker[k]===m[k])};
 return Object.freeze({read,matches,retain(input){if(!closedAssetObject(input,['key','digest','claimId']))throw failure();const s=read();if(s.error)throw failure();if(s.marker){if(['key','digest','claimId'].every(k=>s.marker[k]===input[k]))return s.marker;throw failure()}const marker=Object.freeze({version:1,...input,role:s.role,createdAt:Date.now()});if(!valid(marker))throw failure();try{if(!s.current())throw failure();s.storage.setItem(s.storageKey,JSON.stringify(marker));if(!s.current()||!matches(marker))throw failure();return marker}catch{throw failure()}},retire(marker){const s=read();if(s.error||!matches(marker))throw failure();try{if(!s.current())throw failure();s.storage.removeItem(s.storageKey);if(!s.current()||s.storage.getItem(s.storageKey)!==null||!s.current())throw failure()}catch{throw failure()}}});
}
export function prepareStaffDocumentCreation(file,documentType,classification){
 if(!file||typeof file.name!=='string'||!file.name.trim()||file.name.length>255||/[\\/\u0000-\u001f\u007f]/.test(file.name)||!['application/pdf','image/jpeg','image/png'].includes(file.type)||!Number.isSafeInteger(file.size)||file.size<1||file.size>10*1024*1024||typeof file.arrayBuffer!=='function'||!['policy_declaration','estimate','photo','invoice','correspondence','mortgage_statement','other'].includes(documentType)||!['internal','customer_shareable','restricted'].includes(classification))throw TypeError('A supported synthetic file and metadata are required.');
 return Object.freeze({fileName:file.name.trim(),mediaType:file.type,documentType,byteSize:file.size,classification});
}
export async function staffDocumentCreationDigest(claimId,payload,{current=()=>true}={}){
 if(!clientAssetId(claimId)||!closedAssetObject(payload,['fileName','mediaType','documentType','byteSize','classification']))throw failure();
 const normalized=prepareStaffDocumentCreation({name:payload.fileName,type:payload.mediaType,size:payload.byteSize,arrayBuffer(){}},payload.documentType,payload.classification);
 if(current()!==true)throw failure();const bytes=await globalThis.crypto.subtle.digest('SHA-256',new TextEncoder().encode(JSON.stringify({domain:'ocs.staff-document-create.v1',claimId:claimId.toLowerCase(),payload:normalized})));if(current()!==true)throw failure();return[...new Uint8Array(bytes)].map(v=>v.toString(16).padStart(2,'0')).join('');
}
