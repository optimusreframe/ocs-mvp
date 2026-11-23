import {closedAssetObject,clientAssetId} from './staff-client-asset-sdk.js';
import {projectClaimDocumentReadRecord} from './claim-document-read-reference.js';
const fail=code=>Object.assign(Error('The document version request could not be verified.'),{code});
const invalid=()=>{throw fail('STAFF_DOCUMENT_VERSION_RESPONSE_INVALID');};
const input=()=>{throw fail('STAFF_DOCUMENT_VERSION_INPUT_INVALID');};
const canonical=(value,bad)=>clientAssetId(value)?value.toLowerCase():bad();
const key=value=>typeof value==='string'&&value.length>=16&&value.length<=128&&!/[\u0000-\u001f\u007f]/.test(value)?value:input();
const exact=(value,keys,bad=invalid)=>{if(!closedAssetObject(value,keys)||Reflect.ownKeys(value).some(k=>!Object.getOwnPropertyDescriptor(value,k).enumerable))bad();};
const readKeys=['id','claimId','documentType','fileName','mediaType','byteSize','classification','scanStatus','status','visibility','policyholderId','templateSource','version','visibilityRevision','createdAt','updatedAt'];
const mutationKeys=readKeys.filter(k=>!['policyholderId','templateSource'].includes(k));
function reference(raw,claim){exact(raw,readKeys,input);let value;try{value=projectClaimDocumentReadRecord(raw,claim,canonical(raw.id,input));}catch{input();}
 if(value.visibility!=='internal'||value.templateSource!==null||['policy_source','generated_template'].includes(value.documentType)||!Number.isSafeInteger(value.byteSize)||value.byteSize<1||!(value.status==='available_internal'&&value.scanStatus==='clean'||value.status==='quarantined'&&['pending','rejected'].includes(value.scanStatus)))input();return value;
}
function outcome(raw,claim,document){exact(raw,['claimId','documentId','state','artifactId']);if(canonical(raw.claimId,invalid)!==claim||canonical(raw.documentId,invalid)!==document||!['unknown','created','cancelled'].includes(raw.state))invalid();const artifactId=raw.state==='created'?canonical(raw.artifactId,invalid):raw.artifactId;if(raw.state!=='created'&&artifactId!==null)invalid();return Object.freeze({claimId:claim,documentId:document,state:raw.state,artifactId});}
function mutation(raw,ref){exact(raw,mutationKeys);let projected;try{projected=projectClaimDocumentReadRecord({...raw,policyholderId:null,templateSource:null},ref.claimId,ref.id);}catch{invalid();}if(projected.version<=ref.version||projected.visibilityRevision<ref.visibilityRevision)invalid();return Object.freeze(Object.fromEntries(mutationKeys.map(k=>[k,projected[k]])));}
export function createStaffDocumentVersionSdk({agencyId,current,writable,fetchImpl=globalThis.fetch}={}){
 agencyId=canonical(agencyId,input);if(typeof current!=='function'||typeof writable!=='function'||typeof fetchImpl!=='function')throw TypeError('Current read and write leases and a document transport are required.');
 const changed=()=>Object.assign(fail('STAFF_DOCUMENT_VERSION_CONTEXT_CHANGED'),{status:409});
 function check(write=false,sent=false){let active=false;try{active=current()===true;}catch{}if(!active)throw changed();if(write){let allowed=false;try{allowed=writable()===true;}catch{}if(!allowed)throw sent?changed():Object.assign(fail('STAFF_DOCUMENT_VERSION_WRITE_UNAVAILABLE'),{status:409});}}
 function signalValid(signal){if(signal!==null&&(typeof signal!=='object'||typeof signal.aborted!=='boolean'||typeof signal.addEventListener!=='function'))input();}
 const aborted=signal=>{if(signal?.aborted)throw fail('STAFF_DOCUMENT_VERSION_UNCONFIRMED');};
 async function request(path,{method='GET',token=null,body,headers={},signal=null,expected=200}={}){
  const write=method==='POST';check(write);signalValid(signal);aborted(signal);
  const options={method,credentials:'same-origin',cache:'no-store',redirect:'error',headers:{accept:'application/json','x-ocs-agency-id':agencyId,...headers,...(token===null?{}:{'idempotency-key':token})},...(body===undefined?{}:{body}),...(signal===null?{}:{signal})};
  let response;try{response=await fetchImpl(path,options);}catch{check(write,true);throw fail('STAFF_DOCUMENT_VERSION_UNCONFIRMED');}check(write,true);aborted(signal);
  if(response?.status!==expected){if(!Number.isInteger(response?.status)||response.status<400||response.status>599)invalid();throw Object.assign(Error('The document version request was rejected.'),{status:response.status});}
  let raw;try{raw=await response.json();}catch{check(write,true);aborted(signal);invalid();}check(write,true);aborted(signal);return raw;
 }
 const path=(claim,document)=>'/v1/claims/'+encodeURIComponent(claim)+'/documents/'+encodeURIComponent(document);
 return Object.freeze({
  async receiveVersion(claimId,record,file,nonce,{signal=null}={}){
   check(true);const claim=canonical(claimId,input),ref=reference(record,claim),token=key(nonce);signalValid(signal);aborted(signal);
   if(!file||!['application/pdf','image/jpeg','image/png'].includes(file.type)||file.type!==ref.mediaType.toLowerCase()||!Number.isSafeInteger(file.size)||file.size<1||file.size>10*1024*1024||typeof file.arrayBuffer!=='function')input();
   const size=file.size,mediaType=file.type;let buffer;try{buffer=await file.arrayBuffer();}catch{check(true);throw fail('STAFF_DOCUMENT_VERSION_FILE_UNREADABLE');}check(true);aborted(signal);
   let length;try{length=Object.getOwnPropertyDescriptor(ArrayBuffer.prototype,'byteLength').get.call(buffer);}catch{input();}if(length!==size)input();const body=Uint8Array.from(new Uint8Array(buffer)).buffer;check(true);
   const raw=await request(path(claim,ref.id)+'/versions',{method:'POST',token,body,signal,expected:201,headers:{'content-type':'application/octet-stream','x-ocs-file-media-type':mediaType,'if-match':'"'+ref.version+'-'+ref.visibilityRevision+'"'}});check(true,true);const value=mutation(raw,ref);check(true,true);return value;
  },
  async readIntent(claimId,documentId,nonce,{signal=null}={}){check();const claim=canonical(claimId,input),document=canonical(documentId,input),token=key(nonce);const raw=await request(path(claim,document)+'/version-creation-intent',{token,signal});check();const value=outcome(raw,claim,document);check();return value;},
  async cancelIntent(claimId,documentId,nonce,{signal=null}={}){check(true);const claim=canonical(claimId,input),document=canonical(documentId,input),token=key(nonce);const raw=await request(path(claim,document)+'/version-creation-intent/cancel',{method:'POST',token,body:'{}',signal,headers:{'content-type':'application/json'}});check(true,true);const value=outcome(raw,claim,document);check(true,true);return value;},
  async readRecord(claimId,documentId,{signal=null}={}){check();const claim=canonical(claimId,input),document=canonical(documentId,input),raw=await request(path(claim,document),{signal});check();let value;try{value=projectClaimDocumentReadRecord(raw,claim,document);}catch{invalid();}check();return value;},
 });
}
