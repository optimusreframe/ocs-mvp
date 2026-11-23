import {closedAssetObject,clientAssetId} from './staff-client-asset-sdk.js';
import {projectClaimDocumentReadRecord} from './claim-document-read-reference.js';
const invalid=()=>{throw Object.assign(Error('The document creation outcome could not be verified.'),{code:'STAFF_DOCUMENT_CREATE_INVALID'});};
const id=value=>{if(!clientAssetId(value))invalid();return value.toLowerCase();};
const nonce=value=>{if(typeof value!=='string'||value.length<16||value.length>128||/[\u0000-\u001f\u007f]/.test(value))invalid();return value;};
function project(raw,claimId){
 if(!closedAssetObject(raw,['claimId','state','documentId'])||Reflect.ownKeys(raw).some(k=>!Object.getOwnPropertyDescriptor(raw,k).enumerable))invalid();
 if(id(raw.claimId)!==claimId||!['unknown','created','cancelled'].includes(raw.state))invalid();
 const documentId=raw.state==='created'?id(raw.documentId):raw.documentId;
 if(raw.state!=='created'&&documentId!==null)invalid();
 return Object.freeze({claimId,state:raw.state,documentId});
}
// Scope-bound transport only: no automatic retry, write, local storage or upload
// follows a lookup. The existing document reader projects current metadata.
export function createStaffDocumentCreationSdk({agencyId,current,fetchImpl=globalThis.fetch}={}){
 agencyId=id(agencyId);if(typeof current!=='function'||typeof fetchImpl!=='function')throw TypeError('A current document context and transport are required.');
 const check=()=>{if(current()!==true)throw Object.assign(Error('The document workspace changed.'),{status:409,code:'STAFF_DOCUMENT_CREATE_CONTEXT_CHANGED'});};
 async function request(path,{key=null,cancel=false}={}){
  check();const headers={accept:'application/json','x-ocs-agency-id':agencyId};if(key!==null)headers['idempotency-key']=nonce(key);
  const options={method:cancel?'POST':'GET',credentials:'same-origin',cache:'no-store',redirect:'error',headers};if(cancel){headers['content-type']='application/json';options.body='{}';}
  let response;try{response=await fetchImpl(path,options);}catch{check();throw Object.assign(Error('The document creation request could not be confirmed.'),{code:'STAFF_DOCUMENT_CREATE_UNCONFIRMED'});}check();
  if(response?.status!==200){if(!Number.isInteger(response?.status)||response.status<400||response.status>599)invalid();throw Object.assign(Error('The document creation request could not be confirmed.'),{status:response.status});}
  let raw;try{raw=await response.json();}catch{check();invalid();}check();return raw;
 }
 const path=claimId=>'/v1/claims/'+encodeURIComponent(claimId)+'/document-creation-intent';
 return Object.freeze({
  async readIntent(claimId,key){const ref=id(claimId),token=nonce(key);return project(await request(path(ref),{key:token}),ref);},
  async cancelIntent(claimId,key){const ref=id(claimId),token=nonce(key);return project(await request(path(ref)+'/cancel',{key:token,cancel:true}),ref);},
  async readRecord(claimId,documentId){const claim=id(claimId),document=id(documentId);return projectClaimDocumentReadRecord(await request('/v1/claims/'+encodeURIComponent(claim)+'/documents/'+encodeURIComponent(document)),claim,document);},
 });
}
