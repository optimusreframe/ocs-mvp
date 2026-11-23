import{createStaffClaimCapabilityClient}from'./staff-claim-capability-client.js';
import{createStaffClaimPolicyObserver}from'./staff-claim-policy-receipt.js';
import {hasPendingStaffMortgageMutation} from './staff-mortgage-context.js';
import {captureStaffClaimMutationScope} from './staff-claim-assignment.js';
import {redactStaffClaimScopeAfterDeniedRead} from './staff-claim-edit.js';
import {readAccessDenied} from './read-access-denied.js';
const kinds=['properties','policies','claims','accessPolicy','policyDocuments','claimDocuments'];
const methods={properties:'readProperties',policies:'readPolicies',policyDocuments:'readPolicyDocuments',claimDocuments:'readClaimDocuments'};
const documents=kind=>kind==='policyDocuments'||kind==='claimDocuments';
const empty=()=>Object.fromEntries(kinds.map(kind=>[kind,null]));
const changed='El contexto del dossier cambió. Actualiza la lectura antes de continuar.';
function clearMortgage(context){context.staffMortgageRequests.clear();context.staffMortgageRecords={}}
function capture(context,generation){
 let policy=null;const base=captureStaffClaimMutationScope(context),clientId=context.staffClientProfile?.id,clientGeneration=context.staffClientGeneration,version=context.staffClaimsDetail?.version;
 const owner=()=>base.current()&&clientId&&context.staffClientProfile?.id===clientId&&context.staffClaimsDetail?.clientId===clientId&&context.staffClaimsRequestedClaimId===base.claimId&&context.staffClientRecordsGeneration===generation;
 return{...base,clientId,owner,current:()=>Boolean(owner()&&context.staffClientGeneration===clientGeneration&&context.staffClaimsDetail?.version===version&&(!policy||context.staffClaimDetailReadIdentity===policy.core&&policy.core.current()&&policy.core.policyReceipt===policy.receipt)),bindPolicyReceipt(){const core=context.staffClaimDetailReadIdentity;policy={core,receipt:core.policyReceipt}}};
}
function canRead(context,kind){return context.staffCapabilitiesVerified&&context.staffClientCanRead&&(!documents(kind)||context.staffDocumentsRead)&&(kind!=='claims'||context.staffCanReadWorkflow)}
function idle(context){return !hasPendingStaffMortgageMutation(context.staffMortgageRecords)&&!context.staffClientSaving&&!context.staffClientUpdateAttempt&&!context.staffClaimsSaving&&!context.staffClaimEditAttempt&&!context.staffWorkflowMutation&&!context.staffClaimMutationRetry}
function cancelledOwned(context,scope){
 if(!scope.owner()||scope.current()&&context.staffCapabilitiesVerified&&context.staffClientCanRead)return;
 context.staffClientRecords=null;context.staffClientRecordErrors={scope:changed,...Object.fromEntries(kinds.map(kind=>[kind,changed]))};clearMortgage(context);
}
async function denied(context,error,kind,scope,blocked){
 if(!scope.current())return;
 if(error.status===401){await redactStaffClaimScopeAfterDeniedRead(context,error,scope);return}
 if(kind==='properties'||kind==='policies'){
  context.staffClientCanWrite=false;context.staffClientProfileDraft=null;context.staffClientReadBlocked=true;
  context.redactStaffClientDossierAfterDeniedRead(error.message);return;
 }
 if(documents(kind)){
  blocked.add('policyDocuments');blocked.add('claimDocuments');context.staffDocumentsRead=false;context.staffPolicyDrafts={};
  context.staffClientRecords={...(context.staffClientRecords||empty()),policyDocuments:null,claimDocuments:null};context.staffClientRecordErrors={...context.staffClientRecordErrors,policyDocuments:error.message,claimDocuments:error.message};
 }else{
  blocked.add(kind);context.staffClientRecords={...(context.staffClientRecords||empty()),[kind]:null};context.staffClientRecordErrors={...context.staffClientRecordErrors,[kind]:error.message};
  if(kind==='accessPolicy')clearMortgage(context);
 }
 context.renderStaffAuthGate();
}
async function readPage(client,kind,scope,cursor){
 if(kind==='claims')return client.list({clientId:scope.clientId,sort:'updated_desc',...(cursor?{cursor}:{})});
 const parent=kind==='claimDocuments'?scope.claimId:scope.clientId;
 return cursor?client[methods[kind]](parent,cursor):client[methods[kind]](parent);
}
async function policySnapshot(context,client,scope){
 const current=()=>scope.current()&&idle(context)&&canRead(context,'properties');
 const lease=createStaffClaimCapabilityClient(client,{current,role:scope.role,observeSnapshot:createStaffClaimPolicyObserver(context,{...scope,current})});
 const snapshot=await lease.readCapabilitiesSnapshot();scope.bindPolicyReceipt();return snapshot;
}
async function metadataError(context,error,scope,kind=null){
 if(!scope.current())return;
 if(error.status===401){await redactStaffClaimScopeAfterDeniedRead(context,error,scope);return}
 if(context.staffClientRecords)context.staffClientRecords={...context.staffClientRecords,accessPolicy:null};
 clearMortgage(context);
 context.staffClientRecordErrors={...context.staffClientRecordErrors,...Object.fromEntries((kind?[kind,'accessPolicy']:kinds).map(key=>[key,error.message]))};
 context.renderStaffAuthGate();
}
export async function loadStaffClientRecordsWithContext(context){
 if(!context.staffCapabilitiesVerified||!context.staffClientCanRead||!context.staffClientProfile||context.staffClientRecordsLoading||!idle(context)||Object.values(context.staffMortgageRecords||{}).some(state=>state?.saving||state?.form))return;
 const generation=++context.staffClientRecordsGeneration,scope=capture(context,generation);
 if(!scope.current())return;
 const previous=context.staffClientRecords||empty(),blocked=new Set();
 context.staffClientRecordsLoading=true;context.staffClientRecordMoreLoading='';context.staffClientRecordErrors={};
 context.staffClientRecords={...previous,accessPolicy:null,...(!context.staffDocumentsRead?{policyDocuments:null,claimDocuments:null}:{}),...(!context.staffCanReadWorkflow?{claims:null}:{})};if(!context.staffDocumentsRead)context.staffPolicyDrafts={};clearMortgage(context);context.renderStaffAuthGate();
 let phase='metadata';const allowed=kind=>scope.current()&&idle(context)&&canRead(context,kind)&&!blocked.has(kind);
 try{
  const client=await context.staffClaimsClientForSession();if(!allowed('properties'))return;
  const snapshot=await policySnapshot(context,client,scope);if(!scope.current())return;phase='resources';
  const jobs=kinds.filter(kind=>kind!=='accessPolicy'&&canRead(context,kind));
  const results=await Promise.all(jobs.map(async kind=>{
   try{if(!allowed(kind))return[kind,{skipped:true}];const value=await readPage(client,kind,scope);if(!allowed(kind))return[kind,{skipped:true}];return[kind,{value}]}
   catch(error){if(scope.current()&&readAccessDenied(error))await denied(context,error,kind,scope,blocked);return[kind,{error}]}
  }));
  if(!scope.current())return;
  if(!idle(context)){context.staffClientRecordErrors={scope:changed,...Object.fromEntries(kinds.map(kind=>[kind,changed]))};return}
  const next={...context.staffClientRecords};
  for(const[kind,result]of [['accessPolicy',{value:snapshot.accessPolicy}],...results]){
   if(!allowed(kind)){next[kind]=null;continue}
   if(result.value)next[kind]=result.value;
   else if(result.error){next[kind]=kind==='accessPolicy'?null:previous[kind]||null;context.staffClientRecordErrors={...context.staffClientRecordErrors,[kind]:result.error.message}}
  }
  for(const kind of kinds)if(!canRead(context,kind)||blocked.has(kind))next[kind]=null;
  context.staffClientRecords=next;
  if(next.accessPolicy?.mortgageVisibility!=='visible')clearMortgage(context);
 }catch(error){if(scope.current()){if(phase==='metadata')await metadataError(context,error,scope);else if(readAccessDenied(error))await denied(context,error,'properties',scope,blocked);else context.staffClientRecordErrors=Object.fromEntries(kinds.map(kind=>[kind,error.message]))}}
 finally{if(scope.owner()){cancelledOwned(context,scope);context.staffClientRecordsLoading=false;context.renderStaffAuthGate()}}
}
export async function loadMoreStaffClientRecordsWithContext(context,kind){
 const record=context.staffClientRecords?.[kind];
 if(!methods[kind]&&kind!=='claims'||!record?.nextCursor||context.staffClientRecordsLoading||context.staffClientRecordMoreLoading||!idle(context)||!canRead(context,kind))return;
 const generation=++context.staffClientRecordsGeneration,scope=capture(context,generation),cursor=record.nextCursor,blocked=new Set();
 if(!scope.current())return;
 context.staffClientRecordMoreLoading=kind;context.staffClientRecordErrors={...context.staffClientRecordErrors,[kind]:''};context.renderStaffAuthGate();
 let phase='metadata';const current=()=>scope.current()&&canRead(context,kind)&&idle(context)&&context.staffClientRecords?.[kind]===record;
 try{
  const client=await context.staffClaimsClientForSession();if(!current())return;
  const snapshot=await policySnapshot(context,client,scope);if(!current())return;phase='page';
  const page=await readPage(client,kind,scope,cursor);if(!current())return;
  const ids=new Set(record.items.map(item=>item.id));
  context.staffClientRecords={...context.staffClientRecords,accessPolicy:snapshot.accessPolicy,[kind]:{items:[...record.items,...page.items.filter(item=>!ids.has(item.id)&&(ids.add(item.id),true))],nextCursor:page.nextCursor}};
 }catch(error){if(!scope.current()||context.staffClientRecords?.[kind]!==record)return;if(phase==='metadata'){await metadataError(context,error,scope,kind);return}if(readAccessDenied(error)){await denied(context,error,kind,scope,blocked);return}context.staffClientRecordErrors={...context.staffClientRecordErrors,[kind]:error.message}}
 finally{if(scope.owner()){cancelledOwned(context,scope);if(scope.current()&&!idle(context))context.staffClientRecordErrors={...context.staffClientRecordErrors,[kind]:changed};context.staffClientRecordMoreLoading='';context.renderStaffAuthGate()}}
}
