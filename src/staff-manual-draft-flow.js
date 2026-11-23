import{assertStaffDocumentReadCapability}from'./read-access-denied.js';
import{createStaffManualDraftWriteFlow}from'./staff-manual-draft-write-flow.js';
import{readActiveManualDraftClient}from'./staff-manual-draft-client.js';
import{createClientAssetJournal,clientAssetDigest}from'./staff-client-asset-journal.js';
import{clientAssetId}from'./staff-client-asset-sdk.js';
const fail=status=>Object.assign(Error('Current manual draft access could not be verified.'),{status});
export function createStaffManualDraftFlow({client,clientId,documentId,getContext,current:owner=()=>true,journal:provided,storage,blocked=()=>false,onChange=()=>{},onDenied=async()=>{},onCommitted=async()=>true,nonce=()=>globalThis.crypto.randomUUID(),digest=clientAssetDigest}={}){
 const auth=getContext(),{agencyId,membershipId,role}=auth?.selectedAgency??{};let alive=true,busy=false,attempt=null,committed=null,message='',storageFailed=false;
 const current=()=>alive&&owner()&&getContext()===auth&&auth?.mode==='workspace-unavailable'&&auth.selectedAgency?.agencyId===agencyId&&auth.selectedAgency?.membershipId===membershipId&&auth.selectedAgency?.role===role;
 const journal=provided??createClientAssetJournal({agencyId,membershipId,clientId,role,current,storage});
 const own=m=>m?.entity==='policy_draft'&&m.documentId===documentId,emit=()=>{if(current())onChange()};
 async function authority(proof=current,create=false){if(!proof()||blocked())return false;const caps=await client.readCapabilitiesSnapshot();if(!proof()||blocked())return false;if(caps.role!==role)throw fail(401);if(!caps.capabilities.includes('clients.read'))throw Object.assign(fail(403),{clientParentDenied:true});assertStaffDocumentReadCapability(caps);if(!caps.capabilities.includes('documents.extract'))throw fail(403);if(role!=='agency_admin'&&caps.accessPolicy?.mortgageVisibility!=='visible')throw fail(404);if(create&&!await readActiveManualDraftClient(client,clientId,()=>proof()&&!blocked()))return false;return true}
 async function run(fn){if(!current()||blocked()||busy)return false;busy=true;message='';emit();try{return await fn()}catch(error){if(current()){if([401,403,404].includes(error.status)){attempt=null;message=error.status===401?'session':'denied';await onDenied(error,error.clientParentDenied===true||error.status===401)}else{if(attempt&&!attempt.proof())attempt=null;if(error.message==='storage'){storageFailed=true;message='storage'}else message=error instanceof TypeError&&!journal.read().marker?'invalid':error.message==='digest'?'draftMismatch':[409,412,422].includes(error.status)?'changed':'uncertain'}}return false}finally{if(current()){busy=false;emit()}}}
 async function resolve(marker,result){if(!current()||!journal.matches(marker))return false;if(!['committed','cancelled'].includes(result.state)){message='unknown';return false}committed=result.state==='committed'?Object.freeze({entity:'policy_draft',kind:'create',documentId,recordId:result.recordId,record:null}):null;attempt=null;try{journal.retire(marker);storageFailed=false}catch{storageFailed=true;message=committed?'savedStorage':'storage';return false}message=committed?'draftCreated':'fenced';if(committed){try{const ok=await onCommitted(committed);if(current())message=ok?'draftCreated':'savedRefresh'}catch{if(current())message='savedRefresh'}}return true}
 const commandFlow=createStaffManualDraftWriteFlow({client,clientId,documentId,getContext,current,owner, journal,storage,blocked:()=>busy||blocked(),onChange,onDenied,onCommitted,nonce,digest});
 const api={current,isBusy:()=>current()&&(busy||commandFlow.isBusy()),execute(...args){if(!current()||busy||commandFlow.isBusy()||blocked()||journal.read().marker)return false;committed=null;message='';return commandFlow.execute(...args)},clearProjection(){if(busy||commandFlow.isBusy())return false;commandFlow.clearProjection();committed=null;message='';return true},redact(){commandFlow.redact();attempt=null;if(current()){message='denied';emit()}},get state(){if(!current())return{busy:false,marker:null,storageError:false,message:'',committed:null,canRetry:false};const p=journal.read(),w=commandFlow.state;if(p.marker?.entity==='policy_draft_write'||w.busy||!p.marker&&(w.committed||w.message))return{...w,form:null,review:null};return{busy,form:null,review:null,marker:p.marker,foreign:Boolean(p.marker&&!own(p.marker)),storageError:Boolean(p.error||storageFailed),message,committed,canRetry:Boolean(attempt&&attempt.proof()&&own(p.marker)&&journal.matches(attempt.marker))}},
 async create(candidates,{current:requestCurrent=()=>true}={}){
  const p=journal.read();if(!current()||blocked()||busy||commandFlow.isBusy()||p.error||storageFailed||p.marker||!clientAssetId(documentId))return false;commandFlow.clearProjection();const proof=()=>current()&&!blocked()&&requestCurrent();
  return run(async()=>{committed=null;const values=structuredClone(candidates);if(!await authority(proof,true)||!proof())return false;const key=nonce();let retained=null;const record=await client.createPolicyExtractionDraft(clientId,documentId,values,key,{current:proof,prepare:async payload=>{
   const body=structuredClone(payload),hash=await digest('policy_draft','create',clientId,null,null,{documentId,candidates:body});if(!proof())return false;
   retained=journal.retain({entity:'policy_draft',kind:'create',targetId:null,expectedVersion:null,documentId,key,digest:hash});attempt={marker:retained,payload:body,proof};return proof()&&journal.matches(retained);
  }});if(!proof()||!retained||!journal.matches(retained)){message='uncertain';return false}return resolve(retained,{state:'committed',recordId:record.id})});
 },
 async recover(mode='read'){
  if(journal.read().marker?.entity==='policy_draft_write')return commandFlow.recover(mode);
  const p=journal.read();if(!current()||blocked()||busy||p.error||!own(p.marker)||!['read','fence','retry'].includes(mode))return false;const marker=p.marker;
  return run(async()=>{const proof=()=>current()&&!blocked()&&journal.matches(marker);if(!await authority(proof)||!proof())return false;const result=await client.manualDrafts().intent(clientId,documentId,marker.key,mode==='fence'?'fence':'read',proof);if(!proof())return false;
   if(mode==='retry'&&result.state==='unknown'&&attempt&&journal.matches(attempt.marker)&&attempt.proof()){
    const saved=attempt,requestProof=()=>proof()&&attempt===saved&&saved.proof();if(!await readActiveManualDraftClient(client,clientId,requestProof)||!requestProof())return false;const row=await client.createPolicyExtractionDraft(clientId,documentId,saved.payload,marker.key,{current:requestProof,prepare:async payload=>{const hash=await digest('policy_draft','create',clientId,null,null,{documentId,candidates:payload});if(!requestProof())return false;if(hash!==marker.digest)throw Error('digest');return journal.matches(marker)}});if(!requestProof())return false;return resolve(marker,{state:'committed',recordId:row.id});
   }
   return resolve(marker,result);
  });
 },
 async refreshCommitted(){if(commandFlow.state.committed)return commandFlow.refreshCommitted();if(!current()||blocked()||busy||!committed)return false;return run(async()=>{if(!await authority())return false;const ok=await onCommitted(committed);if(current())message=ok?'draftCreated':'savedRefresh';return Boolean(ok)})},
 dispose(){commandFlow.dispose();alive=false;attempt=committed=null}
 };return Object.freeze(api);
}
