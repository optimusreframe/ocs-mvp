import {createStaffDocumentFamilyReviewFlow} from './staff-document-family-review-flow.js';
import {createStaffDocumentFamilyReviewJournal} from './staff-document-family-review-journal.js';
import {projectClaimDocumentReadRecord} from './claim-document-read-reference.js';
import {projectFamilyEvidence,projectFamilyReview} from './staff-document-family-review-sdk.js';
import {clientAssetId} from './staff-client-asset-sdk.js';
export function createStaffDocumentFamilyReviewPanel({client,claimId,getContext,current,getStorage,peerPending=()=>false,onChange=()=>{},onDenied=()=>{},nonce}={}){
 if(typeof client?.documentFamilyReviews!=='function'||typeof client?.readClaimDocument!=='function'||!clientAssetId(claimId)||typeof current!=='function'||typeof getContext!=='function')throw TypeError('A current Admin document review context is required.');
 const auth=getContext(),agency=auth?.selectedAgency,identity={agencyId:agency?.agencyId,membershipId:agency?.membershipId,role:agency?.role};let disposed=false,generation=0,selected=null,flow=null,sdk=null,loading=false,error='',detail=null,review=null;
 let pages={evidence:null,reviews:null},cursors={evidence:null,reviews:null},errors={evidence:'',reviews:''};
 const live=()=>{try{return !disposed&&current()===true&&getContext()===auth&&auth?.mode==='workspace-unavailable'&&auth.selectedAgency===agency&&identity.role==='agency_admin'&&Object.entries(identity).every(([k,v])=>agency[k]===v);}catch{return false;}};
 const journal=createStaffDocumentFamilyReviewJournal({getContext,current:live,...(getStorage?{getStorage}:{})});
 function reset(){generation++;flow?.dispose();flow=null;sdk=null;selected=null;loading=false;error='';detail=null;review=null;pages={evidence:null,reviews:null};cursors={evidence:null,reviews:null};errors={evidence:'',reviews:''};}
 const notify=()=>{if(live())onChange();},active=t=>live()&&generation===t;
 function blocked(){if(!live())return false;const p=journal.read();return Boolean(loading||p.error||p.marker||flow?.view().locked);}
 function view(){if(!live()){reset();return {available:false,locked:false};}const p=journal.read(),command=flow?.view()??null;return {available:true,selected:selected?Object.freeze({...selected}):null,loading,error,detail,review,pages:{...pages},cursors:{...cursors},errors:{...errors},command,marker:p.marker,storageError:Boolean(p.error),locked:Boolean(loading||p.error||p.marker||command?.locked),peerBlocked:peerPending()===true};}
 async function permission(t){const caps=await client.readCapabilitiesSnapshot();if(!active(t))return false;if(caps?.role!=='agency_admin'||!caps.capabilities?.includes('agency.access.manage')||!caps.capabilities?.includes('documents.read'))throw Object.assign(Error('Current document review access is unavailable.'),{status:403});return true;}
 async function parent(t,id){const raw=await client.readClaimDocument(claimId,id);if(!active(t))return null;const record=projectClaimDocumentReadRecord(raw,claimId,id);if(selected?.id===record.id)selected.fileName=record.fileName;return Object.freeze({id:record.id,fileName:record.fileName});}
 function failure(e,{pendingProbe=false}={}){if([401,403,404].includes(e?.status)){if(pendingProbe&&e.status===404){reset();error='other';return;}reset();error='denied';onDenied(e);}else error=e?.status===400?'changed':'error';}
 async function run(fn,options){if(!live()||loading||flow?.view().busy)return false;const t=generation;loading=true;error='';notify();try{return await fn(t);}catch(e){if(active(t)){failure(e,options);notify();}return false;}finally{if(active(t)){loading=false;notify();}}}
 async function readPage(t,kind,cursor=null){const target=selected,a=sdk;if(!target||!a||!await permission(t))return false;await parent(t,target.id);if(!active(t))return false;try{const page=await a[kind==='evidence'?'listEvidence':'listReviews'](target.id,{cursor,limit:25});if(!active(t))return false;pages[kind]=page;cursors[kind]=cursor;errors[kind]='';return true;}catch(e){if(!active(t))return false;if([401,403,404].includes(e?.status))throw e;pages[kind]=null;errors[kind]=e.status===400?'changed':'error';return false;}}
 async function open(documentId,{pendingProbe=false}={}){
  if(!live()||!clientAssetId(documentId)||loading||flow?.view().busy)return false;const p=journal.read();if(p.error||p.marker&&p.marker.documentId!==documentId.toLowerCase())return false;if(flow?.view().preview)return false;
  reset();const id=documentId.toLowerCase();return run(async t=>{if(!await permission(t))return false;const record=await parent(t,id);if(!active(t))return false;selected={...record};const owner=selected,bound=()=>live()&&selected===owner;
   sdk=await client.documentFamilyReviews({membershipId:identity.membershipId,current:bound});if(!active(t))return false;
   flow=createStaffDocumentFamilyReviewFlow({client,documentId:id,getContext,current:bound,...(getStorage?{getStorage}:{}),peerPending,onChange:notify,onDenied:e=>{if(live())failure(e);},onCommitted:async value=>{if(bound()){review=value;onChange();}},...(nonce?{nonce}:{})});
   await readPage(t,'evidence');if(!active(t))return false;await readPage(t,'reviews');return active(t);
  },{pendingProbe});
 }
 async function select(kind,id){if(!selected||view().locked||peerPending())return false;return run(async t=>{if(!await permission(t))return false;await parent(t,selected.id);if(!active(t))return false;if(kind==='evidence'){const raw=await sdk.readEvidence(selected.id,id);if(!active(t))return false;detail=projectFamilyEvidence(raw,identity.agencyId.toLowerCase(),selected.id,id.toLowerCase());review=null;}else{const raw=await sdk.readReview(selected.id,id);if(!active(t))return false;const value=projectFamilyReview(raw,identity.agencyId.toLowerCase(),selected.id,id.toLowerCase()),e=await sdk.readEvidence(selected.id,value.evidenceId);if(!active(t))return false;detail=projectFamilyEvidence(e,identity.agencyId.toLowerCase(),selected.id,value.evidenceId);review=value;}return true;});}
 async function action(kind,value){if(!live())return false;
  if(kind==='inspect'){notify();return true;}if(kind==='openPending'){const p=journal.read();return p.marker?open(p.marker.documentId,{pendingProbe:true}):false;}
  if(kind==='close'){if(loading||flow?.view().busy)return false;reset();notify();return true;}
  if(kind==='evidence'||kind==='review')return select(kind,value);
  if(kind==='page'){if(!selected||view().locked)return false;const {list,cursor}=value;if(!['evidence','reviews'].includes(list))return false;return run(t=>readPage(t,list,cursor));}
  if(!flow||loading)return false;const t=generation;let result;
  if(kind==='request')result=detail?await flow.prepareRequest(detail.id):false;
  else if(kind==='accept'||kind==='reject')result=review?await flow.prepareDecision(review.id,kind==='accept'?'accepted_for_planning':'rejected'):false;
  else if(['confirm','back','recover','reviewCancel','confirmCancel','backCancel'].includes(kind))result=await flow[kind]();else return false;
  if(!active(t))return false;if(result&&['confirm','recover','confirmCancel'].includes(kind)&&!flow.view().marker){await run(async token=>{await readPage(token,'reviews');return active(token);});}notify();return result;
 }
 return Object.freeze({current:live,view,blocked,open,action,journal,reset,async revalidate(){if(!selected||view().locked)return false;return run(async t=>{await readPage(t,'evidence',cursors.evidence);if(active(t))await readPage(t,'reviews',cursors.reviews);return active(t);});},dispose(){disposed=true;reset();}});
}
