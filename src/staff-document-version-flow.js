import {createStaffDocumentVersionJournal} from './staff-document-version-journal.js';
import {createTaskWriteLease} from './task-write-lease.js';
import {projectClaimDocumentReadRecord} from './claim-document-read-reference.js';
const empty=()=>({busy:false,selection:null,review:null,cancelReview:false,result:null,message:''});
export function eligibleStaffDocumentVersion(r){return r?.visibility==='internal'&&r.templateSource===null&&!['policy_source','generated_template'].includes(r.documentType)&&Number.isSafeInteger(r.byteSize)&&r.byteSize>0&&(r.status==='available_internal'&&r.scanStatus==='clean'||r.status==='quarantined'&&['pending','rejected'].includes(r.scanStatus));}
const denied=()=>Object.assign(Error('Current document permission is unavailable.'),{status:403});
export function createStaffDocumentVersionFlow({client,claimId,getContext,current,getStorage,writeAllowed=()=>false,peerPending=()=>false,onChange=()=>{},onDenied=()=>{},onCommitted=async()=>{},nonce=()=>globalThis.crypto.randomUUID()}={}){
 const auth=getContext(),agency=auth?.selectedAgency,identity={agencyId:agency?.agencyId,membershipId:agency?.membershipId,role:agency?.role};let disposed=false,epoch=0,state=empty(),sdk=null,canWrite=false,prepared=null;
 const bound=()=>{try{return !disposed&&getContext()===auth&&auth.mode==='workspace-unavailable'&&auth.selectedAgency===agency&&Object.entries(identity).every(([k,v])=>agency[k]===v)&&current()===true;}catch{return false;}};
 const journal=createStaffDocumentVersionJournal({getContext,current:bound,...(getStorage?{getStorage}:{})}),lease=createTaskWriteLease(journal),active=t=>bound()&&t===epoch;
 const writable=()=>bound()&&canWrite&&writeAllowed()===true&&peerPending()!==true;
 const emit=()=>{if(!disposed)onChange();};
 function clear(){epoch++;state=empty();prepared=null;sdk=null;canWrite=false;lease.release();}
 const pending=()=>{const p=journal.read();return {...p,otherClaim:Boolean(p.marker&&p.marker.claimId!==claimId)};};
 function view(){if(!bound()){clear();return {...empty(),marker:null,storageError:false,otherClaim:false,locked:true};}const p=pending();return {...state,marker:p.marker,storageError:Boolean(p.error),otherClaim:p.otherClaim,locked:Boolean(state.busy||state.selection||state.review||state.cancelReview||p.marker||p.error||lease.otherBlocked())};}
 async function permission(t,write=false){const caps=await client.readCapabilitiesSnapshot();if(!active(t))return false;if(caps?.role!==identity.role)throw Object.assign(Error('Identity changed.'),{status:401});if(!caps.capabilities?.includes('documents.read'))throw Object.assign(denied(),{documentsReadDenied:true});canWrite=caps.capabilities.includes('documents.write')&&writeAllowed()===true;if(write&&!writable())throw denied();return true;}
 async function api(t){if(!sdk){const found=await client.documentVersions({current:bound,writable});if(!active(t))return null;sdk=found;}return sdk;}
 async function record(t,id){const a=await api(t);if(!active(t))return null;const raw=await a.readRecord(claimId,id);if(!active(t))return null;return projectClaimDocumentReadRecord(raw,claimId,id);}
 async function run(fn){if(!bound()||state.busy)return false;const t=epoch;state.busy=true;state.message='';emit();try{return await fn(t);}catch(e){if(!active(t)){clear();return false;}state.review=null;state.selection=null;prepared=null;state.cancelReview=false;lease.release();state.result=null;state.message=e?.code==='DOCUMENT_VERSION_STORAGE'?'storage':[401,403,404].includes(e?.status)?'denied':journal.read().marker?'uncertain':'changed';if([401,403,404].includes(e?.status))onDenied(e);return false;}finally{if(active(t)){state.busy=false;if(!state.selection&&!state.review&&!state.cancelReview)lease.release();emit();}}}
 async function settle(t,marker,proof){
  if(!active(t)||!journal.matches(marker))return false;
  if(proof.claimId!==claimId||proof.documentId!==marker.documentId)throw Error('Unbound version outcome.');
  if(proof.state==='unknown'){state.message='unknown';return false;}
  if(proof.state==='cancelled'){if(!await permission(t)||!journal.matches(marker))return false;journal.retire(marker);state.cancelReview=false;state.message='cancelled';return true;}
  if(proof.state!=='created'||!proof.artifactId)throw Error('Invalid version outcome.');
  const now=await record(t,marker.documentId);if(!active(t)||!now||!await permission(t)||!journal.matches(marker))return false;
  state.result=Object.freeze({artifactId:proof.artifactId,document:now});state.cancelReview=false;
  try{journal.retire(marker);}catch{state.message='savedStorage';return false;}
  state.message='saved';lease.release();await onCommitted(now,proof.artifactId);return active(t);
 }
 const same=(a,b)=>JSON.stringify(a)===JSON.stringify(b);
 return Object.freeze({view,current:bound,journal,
  async select(documentId){if(!bound()||view().locked||peerPending()||!lease.acquire(bound))return false;return run(async t=>{if(!await permission(t,true))return false;const ref=await record(t,documentId);if(!active(t)||!await permission(t,true))return false;if(!eligibleStaffDocumentVersion(ref))throw Error('Document is not eligible.');state.result=null;state.selection=ref;return true;});},
  async review(file){const selected=state.selection;if(!bound()||!selected||state.busy||journal.read().marker||!lease.owned())return false;return run(async t=>{
   if(!await permission(t,true))return false;const ref=await record(t,selected.id);if(!active(t))return false;if(!same(ref,selected)||!eligibleStaffDocumentVersion(ref))throw Error('Reference changed.');
   if(!file||file.type!==ref.mediaType.toLowerCase()||!['application/pdf','image/jpeg','image/png'].includes(file.type)||!Number.isSafeInteger(file.size)||file.size<1||file.size>10*1024*1024||typeof file.arrayBuffer!=='function')throw Error('Invalid file.');
   const size=file.size,type=file.type,raw=await file.arrayBuffer();if(!active(t))return false;const length=Object.getOwnPropertyDescriptor(ArrayBuffer.prototype,'byteLength').get.call(raw);if(length!==size)throw Error('Invalid file bytes.');const bytes=Uint8Array.from(new Uint8Array(raw)).buffer;
   const buffer=await globalThis.crypto.subtle.digest('SHA-256',bytes);if(!active(t)||!await permission(t,true))return false;const byteDigest=[...new Uint8Array(buffer)].map(v=>v.toString(16).padStart(2,'0')).join('');
   const hashed=await globalThis.crypto.subtle.digest('SHA-256',new TextEncoder().encode(JSON.stringify({domain:'ocs.staff-document-version.v1',reference:ref,byteDigest,size,type})));if(!active(t)||!await permission(t,true)||!same(await record(t,ref.id),ref)||!active(t))return false;
   prepared={size,type,arrayBuffer:async()=>bytes.slice(0)};state.review=Object.freeze({reference:ref,byteSize:size,mediaType:type,digest:[...new Uint8Array(hashed)].map(v=>v.toString(16).padStart(2,'0')).join('')});return true;
  });},
  back(){if(!bound()||state.busy||journal.read().marker)return false;state.selection=null;state.review=null;state.cancelReview=false;prepared=null;lease.release();emit();return true;},
  async confirm(){const reviewed=state.review,file=prepared;if(!bound()||state.busy||!reviewed||!file||journal.read().marker||!lease.owned())return false;return run(async t=>{
   if(!await permission(t,true))return false;const ref=await record(t,reviewed.reference.id);if(!active(t))return false;if(!same(ref,reviewed.reference)||!eligibleStaffDocumentVersion(ref))throw Error('Reference changed.');if(!await permission(t,true)||state.review!==reviewed||!writable())return false;
   const marker=journal.retain({key:nonce(),digest:reviewed.digest,claimId,documentId:ref.id});state.review=null;state.selection=null;prepared=null;
   const a=await api(t);if(!active(t))return false;await a.receiveVersion(claimId,ref,file,marker.key);if(!active(t)||!await permission(t))return false;const proof=await a.readIntent(claimId,ref.id,marker.key);if(!active(t))return false;return settle(t,marker,proof);
  });},
  async recover(){const p=pending();if(!bound()||state.busy||p.error||!p.marker||p.otherClaim||!lease.acquire(bound))return false;return run(async t=>{if(!await permission(t)||!journal.matches(p.marker))return false;const a=await api(t);if(!active(t))return false;const proof=await a.readIntent(claimId,p.marker.documentId,p.marker.key);if(!active(t))return false;return settle(t,p.marker,proof);});},
  async reviewCancel(){const p=pending();if(!bound()||state.busy||p.error||!p.marker||p.otherClaim||!lease.acquire(bound))return false;return run(async t=>{if(!await permission(t,true)||!journal.matches(p.marker))return false;state.cancelReview=true;return true;});},
  backCancel(){if(!bound()||state.busy)return false;state.cancelReview=false;lease.release();emit();return true;},
  async confirmCancel(){const p=pending();if(!bound()||state.busy||!state.cancelReview||p.error||!p.marker||p.otherClaim||!lease.owned())return false;return run(async t=>{if(!await permission(t,true)||!journal.matches(p.marker))return false;const a=await api(t);if(!active(t)||!writable())return false;const proof=await a.cancelIntent(claimId,p.marker.documentId,p.marker.key);if(!active(t))return false;return settle(t,p.marker,proof);});},
  inspect(){if(!bound()||state.busy)return false;emit();return true;},
  reset(){if(!state.busy){clear();emit();}},
  dispose(){disposed=true;clear();}
 });
}
