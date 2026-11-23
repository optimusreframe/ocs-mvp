import {createStaffDocumentFamilyConsentJournal,familyConsentMarkerCommand} from './staff-document-family-consent-journal.js';
import {createTaskWriteLease} from './task-write-lease.js';
import {clientAssetId} from './staff-client-asset-sdk.js';
import {familyConsentCommand,projectFamilyConsentPlan,projectFamilyConsentTerms,projectFamilyConsentRecord,projectFamilyConsentIntent,verifyFamilyConsentOutcome} from './staff-document-family-consent-sdk.js';
const empty=()=>({busy:false,preview:null,cancelReview:false,result:null,intent:null,message:''});
const denied=()=>Object.assign(Error('Current administrator permission is required.'),{status:403});
// Human consent only; no physical authority. An unresolved marker can be reconciled, retired only after a durable commit or fence outcome.
export function createStaffDocumentFamilyConsentFlow({client,documentId,getContext,current,getStorage,writeAllowed=()=>true,peerPending=()=>false,onChange=()=>{},onDenied=()=>{},onCommitted=async()=>{},nonce=()=>globalThis.crypto.randomUUID()}={}){
 if(!client||typeof getContext!=='function'||typeof current!=='function')throw TypeError('A current human consent workspace is required.');
 const auth=getContext(),agency=auth?.selectedAgency,identity={agencyId:agency?.agencyId,membershipId:agency?.membershipId,role:agency?.role};let disposed=false,epoch=0,state=empty(),sdk=null,canWrite=false;
 // Validate/canonicalize the route without creating or persisting a command identity.
 if(!clientAssetId(documentId))throw TypeError('A document UUID is required.');documentId=documentId.toLowerCase();
 function bound(){try{return !disposed&&getContext()===auth&&auth.mode==='workspace-unavailable'&&auth.selectedAgency===agency&&identity.role==='agency_admin'&&Object.entries(identity).every(([k,v])=>agency[k]===v)&&current()===true;}catch{return false;}}
 const journal=createStaffDocumentFamilyConsentJournal({getContext,current:bound,...(getStorage?{getStorage}:{})}),lease=createTaskWriteLease(journal),active=t=>bound()&&epoch===t;
 const writable=()=>bound()&&canWrite&&writeAllowed()===true&&peerPending()!==true;
 function clear(){epoch++;state=empty();sdk=null;canWrite=false;lease.release();}
 function emit(){if(bound())onChange();}
 function pending(){const p=journal.read();return {...p,otherDocument:Boolean(p.marker&&p.marker.documentId!==documentId)};}
 function view(){if(!bound()){clear();return {...empty(),marker:null,storageError:false,otherDocument:false,locked:true};}const p=pending();return {...state,marker:p.marker,storageError:Boolean(p.error),otherDocument:p.otherDocument,locked:Boolean(state.busy||state.preview||state.cancelReview||p.error||p.marker||lease.otherBlocked())};}
 async function permission(t,write=false){const caps=await client.readCapabilitiesSnapshot();if(!active(t))return false;canWrite=caps?.role==='agency_admin'&&caps.capabilities?.includes('agency.access.manage')===true;if(!canWrite||write&&!writable())throw denied();return true;}
 async function api(t){if(!sdk){const value=await client.documentFamilyConsents({membershipId:identity.membershipId,current:bound,writable});if(!active(t))return null;sdk=value;}return sdk;}
 const agencyId=()=>identity.agencyId.toLowerCase(),membershipId=()=>identity.membershipId.toLowerCase();
 async function plan(t,a,id){const raw=await a.readPlan(documentId,id);if(!active(t))return null;return projectFamilyConsentPlan(raw,agencyId(),documentId,id.toLowerCase());}
 async function terms(t,a,selectors){const raw=await a.previewConsent(documentId,selectors);if(!active(t))return null;return projectFamilyConsentTerms(raw,agencyId(),documentId,selectors);}
 async function record(t,a,id){const raw=await a.readConsent(documentId,id);if(!active(t))return null;return projectFamilyConsentRecord(raw,agencyId(),documentId,id.toLowerCase());}
 const changed=()=>Object.assign(Error('The selected family consent changed.'),{code:'FAMILY_CONSENT_CHANGED'});
 const selectors=t=>({planId:t.planId,terminalFactId:t.terminal.factId,blobPolicyApprovalId:t.policies.blob.approvalId,metadataPolicyApprovalId:t.policies.metadata.approvalId});
 function eligible(p,r,kind){if(kind==='request'){if(!p.planCurrent||!p.consentPreviewAvailable)throw changed();}else if(kind==='decide'){if(r.state!=='requested'||!r.termsCurrent||!r.participantsCurrent||r.requesterMembershipId===membershipId())throw changed();}else if(r.revocation)throw changed();}
 async function run(fn){if(!bound()||state.busy)return false;const t=epoch;state.busy=true;state.message='';emit();try{return await fn(t);}catch(e){if(!active(t)){clear();return false;}state.preview=null;state.cancelReview=false;state.result=null;state.intent=null;state.message=e?.code==='FAMILY_CONSENT_STORAGE'?'storage':[401,403,404].includes(e?.status)?'denied':journal.read().marker?'uncertain':'changed';if([401,403,404].includes(e?.status))onDenied(e);return false;}finally{if(active(t)){state.busy=false;if(!state.preview&&!state.cancelReview)lease.release();emit();}else clear();}}
 async function settle(t,marker,value){const c=familyConsentMarkerCommand(marker);verifyFamilyConsentOutcome(value,c,identity.membershipId.toLowerCase());if(!await permission(t)||!active(t)||!journal.matches(marker))return false;
  try{journal.retire(marker);}catch{state.result=value;state.message='savedStorage';return false;}
  if(!active(t))return false;state.result=value;state.message='saved';try{await onCommitted(value);}catch{if(!active(t))return false;state.message='savedRefresh';return false;}return active(t);
 }
 function intentInput(marker){const {documentId:ignored,...input}=familyConsentMarkerCommand(marker);return input;}
 function intentValue(marker,raw){return projectFamilyConsentIntent(raw,agencyId(),membershipId(),familyConsentMarkerCommand(marker));}
 async function settleIntent(t,marker,value,a){
  if(value.state==='unknown'){state.cancelReview=false;state.intent=value;state.message='uncertain';return false;}
  if(value.state==='committed'){const fact=await record(t,a,marker.requestId);if(!active(t))return false;state.intent=value;state.cancelReview=false;return settle(t,marker,fact);}
  if(!await permission(t)||!active(t)||!journal.matches(marker))return false;
  state.intent=value;state.result=null;state.cancelReview=false;try{journal.retire(marker);}catch{state.message='cancelledStorage';return false;}state.message='cancelled';return true;
 }
 async function prepareRecord(requestId,kind,result){if(!bound()||view().locked||peerPending()||!lease.acquire(bound))return false;return run(async t=>{if(!await permission(t,true))return false;const a=await api(t);if(!active(t))return false;const r=await record(t,a,requestId);if(!active(t))return false;eligible(null,r,kind);const value=kind==='decide'?await terms(t,a,selectors(r.terms)):r.terms;if(!active(t)||!await permission(t,true))return false;if(JSON.stringify(value)!==JSON.stringify(r.terms))throw changed();state.result=null;state.intent=null;state.preview=Object.freeze({kind,plan:null,record:r,terms:value,result});return true;});}
 return Object.freeze({view,current:bound,journal,
  async prepareRequest(planId){if(!bound()||view().locked||peerPending()||!lease.acquire(bound))return false;return run(async t=>{if(!await permission(t,true))return false;const a=await api(t);if(!active(t))return false;const p=await plan(t,a,planId);if(!active(t))return false;eligible(p,null,'request');const value=await terms(t,a,p.consentSelectors);if(!active(t)||!await permission(t,true))return false;if(value.planFingerprint!==p.planFingerprint)throw changed();state.result=null;state.intent=null;state.preview=Object.freeze({kind:'request',plan:p,record:null,terms:value,result:null});return true;});},
  async prepareDecision(requestId,result){if(!['approve','reject'].includes(result))return false;return prepareRecord(requestId,'decide',result);},
  async prepareRevocation(requestId){return prepareRecord(requestId,'revoke',null);},
  back(){if(!bound()||state.busy||journal.read().error||journal.read().marker)return false;state.preview=null;lease.release();emit();return true;},
  async confirm(termsFingerprint){const preview=state.preview;if(!bound()||state.busy||!preview||termsFingerprint!==preview.terms.termsFingerprint||!lease.owned()||journal.read().error||journal.read().marker)return false;return run(async t=>{
   if(!await permission(t,true))return false;const a=await api(t);if(!active(t))return false;let p=null,r=null,value;
   if(preview.kind==='request'){p=await plan(t,a,preview.plan.id);if(!active(t))return false;eligible(p,null,'request');value=await terms(t,a,p.consentSelectors);if(!active(t))return false;}
   else{r=await record(t,a,preview.record.id);if(!active(t))return false;eligible(null,r,preview.kind);value=preview.kind==='decide'?await terms(t,a,selectors(r.terms)):r.terms;if(!active(t))return false;}
   if(JSON.stringify(p)!==JSON.stringify(preview.plan)||JSON.stringify(r)!==JSON.stringify(preview.record)||JSON.stringify(value)!==JSON.stringify(preview.terms))throw changed();if(!await permission(t,true)||!active(t))return false;
   const key=nonce(),c=familyConsentCommand(documentId,{commandKind:preview.kind,commandId:key,requestId:preview.kind==='request'?key:r.id,...selectors(value),termsFingerprint:value.termsFingerprint,result:preview.result}),marker=journal.retain(c);state.preview=null;
   if(!active(t)||!writable()||!lease.owned()||!journal.matches(marker))return false;
   const input=intentInput(marker);if(c.commandKind==='request')await a.requestConsent(documentId,input);else if(c.commandKind==='decide')await a.decideConsent(documentId,input);else await a.revokeConsent(documentId,input);
   if(!active(t)||!await permission(t))return false;const fact=await record(t,a,c.requestId);if(!active(t))return false;return settle(t,marker,fact);
  });},
  async recover(){const p=pending();if(!bound()||state.busy||p.error||!p.marker||p.otherDocument||!lease.acquire(bound))return false;return run(async t=>{if(!await permission(t)||!journal.matches(p.marker))return false;const a=await api(t);if(!active(t))return false;const raw=await a.readCommand(documentId,intentInput(p.marker));if(!active(t))return false;const value=intentValue(p.marker,raw);if(!await permission(t)||!active(t)||!journal.matches(p.marker))return false;return settleIntent(t,p.marker,value,a);});},
  async reviewCancel(){const p=pending();if(!bound()||state.busy||p.error||!p.marker||p.otherDocument||!lease.acquire(bound))return false;return run(async t=>{if(!await permission(t,true)||!journal.matches(p.marker))return false;state.cancelReview=true;state.intent=null;return true;});},
  backCancel(){if(!bound()||state.busy)return false;state.cancelReview=false;lease.release();emit();return true;},
  async confirmCancel(){const p=pending();if(!bound()||state.busy||!state.cancelReview||p.error||!p.marker||p.otherDocument||!lease.owned())return false;return run(async t=>{if(!await permission(t,true)||!journal.matches(p.marker))return false;const a=await api(t);if(!active(t)||!writable()||!journal.matches(p.marker))return false;const raw=await a.cancelCommand(documentId,intentInput(p.marker));if(!active(t))return false;const value=intentValue(p.marker,raw);if(value.state==='unknown')throw changed();if(!await permission(t)||!active(t)||!journal.matches(p.marker))return false;return settleIntent(t,p.marker,value,a);});},
  dispose(){disposed=true;clear();},
 });
}
