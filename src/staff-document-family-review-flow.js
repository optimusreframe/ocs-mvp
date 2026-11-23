import {createStaffDocumentFamilyReviewJournal,familyMarkerCommand} from './staff-document-family-review-journal.js';
import {createTaskWriteLease} from './task-write-lease.js';
import {clientAssetId} from './staff-client-asset-sdk.js';
import {familyReviewCommand,projectFamilyEvidence,projectFamilyReview,projectFamilyIntent,verifyFamilyCommandOutcome} from './staff-document-family-review-sdk.js';
const empty=()=>({busy:false,preview:null,cancelReview:false,result:null,intent:null,message:''});
const denied=()=>Object.assign(Error('Current administrator permission is required.'),{status:403});
// Human planning only. An unresolved marker can be reconciled, retired only after a durable commit or fence outcome.
export function createStaffDocumentFamilyReviewFlow({client,documentId,getContext,current,getStorage,writeAllowed=()=>true,peerPending=()=>false,onChange=()=>{},onDenied=()=>{},onCommitted=async()=>{},nonce=()=>globalThis.crypto.randomUUID()}={}){
 if(!client||typeof getContext!=='function'||typeof current!=='function')throw TypeError('A current human review workspace is required.');
 const auth=getContext(),agency=auth?.selectedAgency,identity={agencyId:agency?.agencyId,membershipId:agency?.membershipId,role:agency?.role};let disposed=false,epoch=0,state=empty(),sdk=null,canWrite=false;
 // Validate/canonicalize the route without creating or persisting a command identity.
 if(!clientAssetId(documentId))throw TypeError('A document UUID is required.');documentId=documentId.toLowerCase();
 function bound(){try{return !disposed&&getContext()===auth&&auth.mode==='workspace-unavailable'&&auth.selectedAgency===agency&&identity.role==='agency_admin'&&Object.entries(identity).every(([k,v])=>agency[k]===v)&&current()===true;}catch{return false;}}
 const journal=createStaffDocumentFamilyReviewJournal({getContext,current:bound,...(getStorage?{getStorage}:{})}),lease=createTaskWriteLease(journal),active=t=>bound()&&epoch===t;
 const writable=()=>bound()&&canWrite&&writeAllowed()===true&&peerPending()!==true;
 function clear(){epoch++;state=empty();sdk=null;canWrite=false;lease.release();}
 function emit(){if(bound())onChange();}
 function pending(){const p=journal.read();return {...p,otherDocument:Boolean(p.marker&&p.marker.documentId!==documentId)};}
 function view(){if(!bound()){clear();return {...empty(),marker:null,storageError:false,otherDocument:false,locked:true};}const p=pending();return {...state,marker:p.marker,storageError:Boolean(p.error),otherDocument:p.otherDocument,locked:Boolean(state.busy||state.preview||state.cancelReview||p.error||p.marker||lease.otherBlocked())};}
 async function permission(t,write=false){const caps=await client.readCapabilitiesSnapshot();if(!active(t))return false;canWrite=caps?.role==='agency_admin'&&caps.capabilities?.includes('agency.access.manage')===true;if(!canWrite||write&&!writable())throw denied();return true;}
 async function api(t){if(!sdk){const value=await client.documentFamilyReviews({membershipId:identity.membershipId,current:bound,writable});if(!active(t))return null;sdk=value;}return sdk;}
 async function evidence(t,a,id){const raw=await a.readEvidence(documentId,id);if(!active(t))return null;return projectFamilyEvidence(raw,identity.agencyId.toLowerCase(),documentId,id.toLowerCase());}
 async function review(t,a,id){const raw=await a.readReview(documentId,id);if(!active(t))return null;return projectFamilyReview(raw,identity.agencyId.toLowerCase(),documentId,id.toLowerCase());}
 const changed=()=>Object.assign(Error('The selected family review changed.'),{code:'FAMILY_REVIEW_CHANGED'});
 function eligible(e,r,result){if(!e.inventoryCurrent||e.status==='blocked'&&result==='accepted_for_planning')throw changed();if(r&&(!r.inventoryCurrent||!r.requesterCurrent||r.state!=='requested'||r.requesterMembershipId===identity.membershipId.toLowerCase()||r.evidenceId!==e.id||r.proposalFingerprint!==e.proposalFingerprint))throw changed();}
 async function run(fn){if(!bound()||state.busy)return false;const t=epoch;state.busy=true;state.message='';emit();try{return await fn(t);}catch(e){if(!active(t)){clear();return false;}state.preview=null;state.cancelReview=false;state.result=null;state.intent=null;state.message=e?.code==='FAMILY_REVIEW_STORAGE'?'storage':[401,403,404].includes(e?.status)?'denied':journal.read().marker?'uncertain':'changed';if([401,403,404].includes(e?.status))onDenied(e);return false;}finally{if(active(t)){state.busy=false;if(!state.preview&&!state.cancelReview)lease.release();emit();}else clear();}}
 async function settle(t,marker,value){const c=familyMarkerCommand(marker);verifyFamilyCommandOutcome(value,c,identity.membershipId.toLowerCase());if(!await permission(t)||!active(t)||!journal.matches(marker))return false;
  try{journal.retire(marker);}catch{state.result=value;state.message='savedStorage';return false;}
  if(!active(t))return false;state.result=value;state.message='saved';try{await onCommitted(value);}catch{if(!active(t))return false;state.message='savedRefresh';return false;}return active(t);
 }
 function intentInput(marker){return {commandKind:marker.kind,commandId:marker.key,requestId:marker.requestId,evidenceId:marker.evidenceId,proposalFingerprint:marker.proposalFingerprint,result:marker.result};}
 function intentValue(marker,raw){return projectFamilyIntent(raw,identity.agencyId.toLowerCase(),identity.membershipId.toLowerCase(),documentId,intentInput(marker));}
 async function settleIntent(t,marker,value,a){
  if(value.state==='unknown'){state.cancelReview=false;state.intent=value;state.message='uncertain';return false;}
  if(value.state==='committed'){const fact=await review(t,a,marker.requestId);if(!active(t))return false;state.intent=value;state.cancelReview=false;return settle(t,marker,fact);}
  if(!await permission(t)||!active(t)||!journal.matches(marker))return false;
  state.intent=value;state.result=null;state.cancelReview=false;try{journal.retire(marker);}catch{state.message='cancelledStorage';return false;}state.message='cancelled';return true;
 }
 return Object.freeze({view,current:bound,journal,
  async prepareRequest(evidenceId){if(!bound()||view().locked||peerPending()||!lease.acquire(bound))return false;return run(async t=>{if(!await permission(t,true))return false;const a=await api(t);if(!active(t))return false;const e=await evidence(t,a,evidenceId);if(!active(t)||!await permission(t,true))return false;eligible(e,null,null);state.result=null;state.intent=null;state.preview=Object.freeze({kind:'request',evidence:e,review:null,result:null});return true;});},
  async prepareDecision(requestId,result){if(!['accepted_for_planning','rejected'].includes(result))return false;if(!bound()||view().locked||peerPending()||!lease.acquire(bound))return false;return run(async t=>{if(!await permission(t,true))return false;const a=await api(t);if(!active(t))return false;const r=await review(t,a,requestId);if(!active(t))return false;const e=await evidence(t,a,r.evidenceId);if(!active(t)||!await permission(t,true))return false;eligible(e,r,result);state.result=null;state.intent=null;state.preview=Object.freeze({kind:'decide',evidence:e,review:r,result});return true;});},
  back(){if(!bound()||state.busy||journal.read().error||journal.read().marker)return false;state.preview=null;lease.release();emit();return true;},
  async confirm(){const preview=state.preview;if(!bound()||state.busy||!preview||!lease.owned()||journal.read().error||journal.read().marker)return false;return run(async t=>{
   if(!await permission(t,true))return false;const a=await api(t);if(!active(t))return false;const e=await evidence(t,a,preview.evidence.id);if(!active(t))return false;let r=null;if(preview.kind==='decide'){r=await review(t,a,preview.review.id);if(!active(t))return false;}
   if(JSON.stringify(e)!==JSON.stringify(preview.evidence)||JSON.stringify(r)!==JSON.stringify(preview.review))throw changed();eligible(e,r,preview.result);if(!await permission(t,true)||!active(t))return false;
   const c=familyReviewCommand(documentId,preview.kind,preview.kind==='request'?{requestId:nonce(),evidenceId:e.id,proposalFingerprint:e.proposalFingerprint}:{requestId:r.id,decisionId:nonce(),result:preview.result,evidenceId:e.id,proposalFingerprint:e.proposalFingerprint});const marker=journal.retain(c);state.preview=null;
   if(!active(t)||!writable()||!journal.matches(marker))return false;
   if(c.kind==='request')await a.requestReview(documentId,{requestId:c.requestId,evidenceId:c.evidenceId,proposalFingerprint:c.proposalFingerprint});else await a.decideReview(documentId,{requestId:c.requestId,decisionId:c.decisionId,result:c.result,evidenceId:c.evidenceId,proposalFingerprint:c.proposalFingerprint});
   if(!active(t)||!await permission(t))return false;const fact=await review(t,a,c.requestId);if(!active(t))return false;return settle(t,marker,fact);
  });},
  async recover(){const p=pending();if(!bound()||state.busy||p.error||!p.marker||p.otherDocument||!lease.acquire(bound))return false;return run(async t=>{if(!await permission(t)||!journal.matches(p.marker))return false;const a=await api(t);if(!active(t))return false;const raw=await a.readCommand(documentId,intentInput(p.marker));if(!active(t))return false;const value=intentValue(p.marker,raw);if(!await permission(t)||!active(t)||!journal.matches(p.marker))return false;return settleIntent(t,p.marker,value,a);});},
  async reviewCancel(){const p=pending();if(!bound()||state.busy||p.error||!p.marker||p.otherDocument||!lease.acquire(bound))return false;return run(async t=>{if(!await permission(t,true)||!journal.matches(p.marker))return false;state.cancelReview=true;state.intent=null;return true;});},
  backCancel(){if(!bound()||state.busy)return false;state.cancelReview=false;lease.release();emit();return true;},
  async confirmCancel(){const p=pending();if(!bound()||state.busy||!state.cancelReview||p.error||!p.marker||p.otherDocument||!lease.owned())return false;return run(async t=>{if(!await permission(t,true)||!journal.matches(p.marker))return false;const a=await api(t);if(!active(t)||!writable()||!journal.matches(p.marker))return false;const raw=await a.cancelCommand(documentId,intentInput(p.marker));if(!active(t))return false;const value=intentValue(p.marker,raw);if(value.state==='unknown')throw changed();if(!await permission(t)||!active(t)||!journal.matches(p.marker))return false;return settleIntent(t,p.marker,value,a);});},
  dispose(){disposed=true;clear();},
 });
}
