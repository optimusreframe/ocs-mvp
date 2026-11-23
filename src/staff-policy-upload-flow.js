import{createClientAssetJournal,clientAssetDigest}from'./staff-client-asset-journal.js';
import{verifyPolicyUploadAuthority}from'./policy-upload-authority.js';
import{clientAssetId}from'./staff-client-asset-sdk.js';
const fail=(status,message='Policy upload access changed.')=>Object.assign(Error(message),{status});
export function createStaffPolicyUploadFlow({client,clientId,getContext,current:owner=()=>true,journal:provided,storage,blocked=()=>false,onChange=()=>{},onDenied=async()=>{},onCommitted=async()=>true,nonce=()=>globalThis.crypto.randomUUID()}={}){
 const auth=getContext(),a=auth?.selectedAgency,{agencyId,membershipId,role}=a??{};const selection={file:null,policyId:null};let alive=true,busy=false,attempt=null,committed=null,message='',storageFailed=false,lastStatus=null;
 const current=()=>alive&&owner()&&getContext()===auth&&auth?.mode==='workspace-unavailable'&&auth.selectedAgency?.agencyId===agencyId&&auth.selectedAgency?.membershipId===membershipId&&auth.selectedAgency?.role===role;
 const journal=provided??createClientAssetJournal({agencyId:agencyId,membershipId:membershipId,clientId,role:role,current,storage});
 const pending=()=>journal.read(),emit=()=>{if(current())onChange()};
 async function authority(read,proof=current){if(!proof()||blocked())return false;if(!read)return verifyPolicyUploadAuthority(client,role,proof);const caps=await client.readCapabilitiesSnapshot();if(!proof()||blocked())return false;if(caps.role!==role)throw fail(401);if(!['documents.read','documents.write'].every(k=>caps.capabilities.includes(k)))throw fail(403);if(role!=='agency_admin'&&caps.accessPolicy?.mortgageVisibility!=='visible')throw fail(404);return true}
 async function run(fn){if(!current()||blocked()||busy)return false;busy=true;message='';lastStatus=null;emit();try{return await fn()}catch(e){if(current()){lastStatus=Number.isInteger(e.status)?e.status:null;if([401,403,404].includes(e.status)){attempt=null;if(committed)committed=Object.freeze({...committed,record:null});selection.file=null;message=e.status===401?'session':'denied';await onDenied(e,false)}else{if(attempt&&!attempt.proof())attempt=null;message=e.message==='storage'?'storage':e.message==='digest'?'uploadMismatch':[409,412,422].includes(e.status)?'changed':'uncertain'}}return false}finally{if(current()){busy=false;emit()}}}
 async function resolve(marker,result,record=null){if(!current()||!journal.matches(marker))return false;if(!['committed','cancelled'].includes(result.state)){message='unknown';return false}committed=result.state==='committed'?Object.freeze({entity:'policy_upload',kind:'create',recordId:result.recordId,record}):null;attempt=null;selection.file=null;try{journal.retire(marker);storageFailed=false}catch{storageFailed=true;message=committed?'savedStorage':'storage';return false}message=committed?'uploaded':'fenced';if(committed){try{const ok=await onCommitted(committed);if(current())message=ok?'uploaded':'savedRefresh'}catch{if(current())message='savedRefresh'}}return true}
 const api={current,get uploadSelection(){return current()?selection:null},isBusy:()=>busy&&current(),clearProjection(){if(busy)return false;committed=null;message='';return true},get state(){if(!current())return{busy:false,marker:null,storageError:false,message:'',committed:null,canRetry:false};const p=pending();return{busy,form:null,review:null,marker:p.marker,foreign:Boolean(p.marker&&p.marker.entity!=='policy_upload'),storageError:Boolean(p.error||storageFailed),errorStatus:lastStatus,message,committed,canRetry:Boolean(attempt&&attempt.proof()&&p.marker?.entity==='policy_upload'&&journal.matches(attempt.marker))}},
 async upload(file,policyId=null,{current:requestCurrent=()=>true}={}){
  const p=pending();if(!current()||blocked()||busy||p.error||storageFailed||p.marker||!file||policyId!==null&&!clientAssetId(policyId))return false;
  const proof=()=>current()&&!blocked()&&requestCurrent();
  return run(async()=>{committed=null;const key=nonce();let retained=null;const record=await client.uploadPolicyDocument(clientId,file,{policyId,idempotencyKey:key,current:proof,authorize:()=>authority(false,proof),prepare:async meta=>{
   if(!proof())return false;if(meta.clientId!==clientId||meta.policyId!==policyId)throw Error('digest');const hash=await clientAssetDigest('policy_upload','create',clientId,null,null,meta);if(!proof())return false;
   retained=journal.retain({entity:'policy_upload',kind:'create',targetId:null,expectedVersion:null,key,digest:hash,policyId});attempt=Object.freeze({marker:retained,file,proof,meta});return proof()&&journal.matches(retained);
  }});if(!proof()||!retained||!journal.matches(retained)){message='uncertain';return false}return resolve(retained,{state:'committed',recordId:record.id},record)});
 },
 async recover(mode='read'){
  const p=pending();if(!current()||blocked()||busy||p.error||p.marker?.entity!=='policy_upload'||!['read','fence','retry'].includes(mode))return false;const marker=p.marker;
  return run(async()=>{const proof=()=>current()&&!blocked()&&journal.matches(marker);if(!await authority(true,proof)||!proof())return false;const result=await client.policyUploads().intent(clientId,marker.key,mode==='fence'?'fence':'read',proof);if(!proof())return false;
   if(mode==='retry'&&result.state==='unknown'&&attempt?.marker.key===marker.key&&attempt.proof()){
    const saved=attempt,requestProof=()=>proof()&&attempt===saved&&saved.proof();
    const record=await client.uploadPolicyDocument(clientId,saved.file,{policyId:marker.policyId,idempotencyKey:marker.key,current:requestProof,authorize:()=>authority(false,requestProof),prepare:async meta=>{const hash=await clientAssetDigest('policy_upload','create',clientId,null,null,meta);if(!requestProof())return false;if(hash!==marker.digest)throw Error('digest');return journal.matches(marker)}});if(!requestProof())return false;return resolve(marker,{state:'committed',recordId:record.id},record)
   }
   return resolve(marker,result);
  });
 },
 async refreshCommitted(){if(!current()||blocked()||busy||!committed)return false;return run(async()=>{if(!await authority(true))return false;const ok=await onCommitted(committed);if(current())message=ok?'uploaded':'savedRefresh';return Boolean(ok)})},
 dispose(){alive=false;attempt=committed=null;selection.file=null;selection.policyId=null}
 };api.uploadPolicy=api.upload;return Object.freeze(api)
}
