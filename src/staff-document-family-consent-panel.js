import {createStaffDocumentFamilyConsentFlow} from './staff-document-family-consent-flow.js';
import {createStaffDocumentFamilyConsentJournal} from './staff-document-family-consent-journal.js';
import {projectClaimDocumentReadRecord} from './claim-document-read-reference.js';
import {projectFamilyConsentPlan,projectFamilyConsentRecord} from './staff-document-family-consent-sdk.js';
import {clientAssetId} from './staff-client-asset-sdk.js';
export function createStaffDocumentFamilyConsentPanel({client,claimId,getContext,current,getStorage,peerPending=()=>false,onChange=()=>{},onDenied=()=>{},nonce}={}){
 if(typeof client?.documentFamilyConsents!=='function'||typeof client?.readClaimDocument!=='function'||!clientAssetId(claimId)||typeof current!=='function'||typeof getContext!=='function')throw TypeError('A current Admin document consent context is required.');
 const auth=getContext(),agency=auth?.selectedAgency,identity={agencyId:agency?.agencyId,membershipId:agency?.membershipId,role:agency?.role};let disposed=false,generation=0,selected=null,flow=null,sdk=null,loading=false,error='',detail=null,consent=null;
 let pages={plans:null,consents:null,jobs:null},cursors={plans:null,consents:null,jobs:null},errors={plans:'',consents:'',jobs:''};
 const live=()=>{try{return !disposed&&current()===true&&getContext()===auth&&auth?.mode==='workspace-unavailable'&&auth.selectedAgency===agency&&identity.role==='agency_admin'&&Object.entries(identity).every(([k,v])=>agency[k]===v);}catch{return false;}};
 const journal=createStaffDocumentFamilyConsentJournal({getContext,current:live,...(getStorage?{getStorage}:{})});
 function reset(){generation++;flow?.dispose();flow=null;sdk=null;selected=null;loading=false;error='';detail=null;consent=null;pages={plans:null,consents:null,jobs:null};cursors={plans:null,consents:null,jobs:null};errors={plans:'',consents:'',jobs:''};}
 const notify=()=>{if(live())onChange();},active=t=>live()&&generation===t;
 function blocked(){if(!live())return false;const p=journal.read();return Boolean(loading||p.error||p.marker||flow?.view().locked);}
 function view(){if(!live()){reset();return {available:false,locked:false};}const p=journal.read(),command=flow?.view()??null;return {available:true,selected:selected?Object.freeze({...selected}):null,loading,error,detail,consent,pages:{...pages},cursors:{...cursors},errors:{...errors},command,marker:p.marker,storageError:Boolean(p.error),locked:Boolean(loading||p.error||p.marker||command?.locked),peerBlocked:peerPending()===true};}
 async function permission(t){const caps=await client.readCapabilitiesSnapshot();if(!active(t))return false;if(caps?.role!=='agency_admin'||!caps.capabilities?.includes('agency.access.manage')||!caps.capabilities?.includes('documents.read'))throw Object.assign(Error('Current document consent access is unavailable.'),{status:403});return true;}
 async function parent(t,id){const raw=await client.readClaimDocument(claimId,id);if(!active(t))return null;const record=projectClaimDocumentReadRecord(raw,claimId,id);if(selected?.id===record.id)selected.fileName=record.fileName;return Object.freeze({id:record.id,fileName:record.fileName});}
 function failure(e,{pendingProbe=false}={}){if([401,403,404].includes(e?.status)){if(pendingProbe&&e.status===404){reset();error='other';return;}reset();error='denied';onDenied(e);}else error=e?.status===400?'changed':'error';}
 async function run(fn,options){if(!live()||loading||flow?.view().busy)return false;const t=generation;loading=true;error='';notify();try{return await fn(t);}catch(e){if(active(t)){failure(e,options);notify();}return false;}finally{if(active(t)){loading=false;notify();}}}
 async function readPage(t,kind,cursor=null){const target=selected,a=sdk;if(!target||!a||!await permission(t))return false;await parent(t,target.id);if(!active(t))return false;try{const page=await a[kind==='plans'?'listPlans':kind==='jobs'?'listJobs':'listConsents'](target.id,{cursor,limit:25});if(!active(t))return false;pages[kind]=page;cursors[kind]=cursor;errors[kind]='';return true;}catch(e){if(!active(t))return false;if([401,403,404].includes(e?.status))throw e;pages[kind]=null;errors[kind]=e.status===400?'changed':'error';return false;}}
 async function open(documentId,{pendingProbe=false}={}){
  if(!live()||!clientAssetId(documentId)||loading||flow?.view().busy)return false;const p=journal.read();if(p.error||p.marker&&p.marker.documentId!==documentId.toLowerCase())return false;if(flow?.view().preview)return false;
  reset();const id=documentId.toLowerCase();return run(async t=>{if(!await permission(t))return false;const record=await parent(t,id);if(!active(t))return false;selected={...record};const owner=selected,bound=()=>live()&&selected===owner;
   sdk=await client.documentFamilyConsents({membershipId:identity.membershipId,current:bound});if(!active(t))return false;
   flow=createStaffDocumentFamilyConsentFlow({client,documentId:id,getContext,current:bound,...(getStorage?{getStorage}:{}),peerPending,onChange:notify,onDenied:e=>{if(live())failure(e);},onCommitted:async value=>{if(bound()){consent=value;detail=null;onChange();}},...(nonce?{nonce}:{})});
   await readPage(t,'plans');if(!active(t))return false;await readPage(t,'consents');if(!active(t))return false;await readPage(t,'jobs');return active(t);
  },{pendingProbe});
 }
 async function select(kind,id){if(!selected||view().locked||peerPending())return false;return run(async t=>{if(!await permission(t))return false;await parent(t,selected.id);if(!active(t))return false;if(kind==='plan'){const raw=await sdk.readPlan(selected.id,id);if(!active(t))return false;detail=projectFamilyConsentPlan(raw,identity.agencyId.toLowerCase(),selected.id,id.toLowerCase());consent=null;}else{const raw=await sdk.readConsent(selected.id,id);if(!active(t))return false;consent=projectFamilyConsentRecord(raw,identity.agencyId.toLowerCase(),selected.id,id.toLowerCase());detail=null;}return true;});}
 async function action(kind,value){if(!live())return false;
  if(kind==='inspect'){notify();return true;}if(kind==='openPending'){const p=journal.read();return p.marker?open(p.marker.documentId,{pendingProbe:true}):false;}
  if(kind==='close'){if(loading||flow?.view().busy)return false;reset();notify();return true;}
  if(kind==='plan'||kind==='consent')return select(kind,value);
  if(kind==='page'){if(!selected||view().locked)return false;const {list,cursor}=value;if(!['plans','consents','jobs'].includes(list))return false;return run(t=>readPage(t,list,cursor));}
  if(!flow||loading)return false;const t=generation;let result;
  if(['request','approve','reject','revoke','confirm','recover','reviewCancel','confirmCancel'].includes(kind)){const ok=await run(async token=>{if(!await permission(token))return false;await parent(token,selected.id);return active(token);});if(!ok||!active(t)||!flow)return false;}
  if(kind==='request')result=detail?await flow.prepareRequest(detail.id):false;
  else if(kind==='approve'||kind==='reject')result=consent?await flow.prepareDecision(consent.id,kind==='approve'?'approve':'reject'):false;
  else if(kind==='revoke')result=consent?await flow.prepareRevocation(consent.id):false;
  else if(['confirm','back','recover','reviewCancel','confirmCancel','backCancel'].includes(kind))result=await flow[kind](kind==='confirm'?value:undefined);else return false;
  if(!active(t))return false;if(result&&['confirm','recover','confirmCancel'].includes(kind)&&!flow.view().marker){await run(async token=>{await readPage(token,'consents');if(active(token))await readPage(token,'jobs',cursors.jobs);return active(token);});}notify();return result;
 }
 return Object.freeze({current:live,view,blocked,open,action,journal,reset,async revalidate(){if(!selected||view().locked)return false;return run(async t=>{await readPage(t,'plans',cursors.plans);if(active(t))await readPage(t,'consents',cursors.consents);if(active(t))await readPage(t,'jobs',cursors.jobs);return active(t);});},dispose(){disposed=true;reset();}});
}
