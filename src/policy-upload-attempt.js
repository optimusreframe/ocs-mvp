const storageKey=(clientId)=>`ocs:pending-policy-upload:v1:${clientId}`;
const validKey=(value)=>typeof value==='string'&&/^[a-z0-9._:-]{16,128}$/i.test(value);

export function policyUploadAttemptScope({actor,role,agencyContext,clientId,policyId=null,fileName,mediaType,byteSize,lastModified=0,contentFingerprint}){
  if([actor,role,agencyContext,clientId,fileName,mediaType].some(value=>typeof value!=='string'||!value)||!/^[a-f0-9]{64}$/.test(contentFingerprint||'')||!Number.isSafeInteger(byteSize)||byteSize<1||!Number.isFinite(lastModified)||lastModified<0)throw new TypeError('A policy upload attempt needs a complete file and tenant scope.');
  return JSON.stringify([actor,role,agencyContext,clientId,policyId||null,fileName,mediaType,byteSize,lastModified,contentFingerprint]);
}

export function getPolicyUploadAttempt(current,{actor,clientId,policyId=null,createKey}){
  if(typeof actor!=='string'||!actor||typeof clientId!=='string'||!clientId||typeof createKey!=='function')throw new TypeError('A policy upload needs a scoped actor, client, and key generator.');
  if(current?.actor===actor&&current?.clientId===clientId&&(current?.policyId||null)===(policyId||null)&&validKey(current?.idempotencyKey))return current;
  const idempotencyKey=createKey();
  if(!validKey(idempotencyKey))throw new TypeError('The policy upload key is invalid.');
  return Object.freeze({actor,clientId,policyId:policyId||null,idempotencyKey});
}

export function readPendingPolicyUpload(storage,clientId){
  if(!storage||typeof clientId!=='string'||!clientId)return null;
  try{
    const value=JSON.parse(storage.getItem(storageKey(clientId))||'null');
    if(!value||!validKey(value.idempotencyKey))return null;
    // This reader exists only to remove legacy upload markers; never expose stored file metadata.
    return {idempotencyKey:value.idempotencyKey};
  }catch{return null}
}

export function clearPendingPolicyUpload(storage,clientId,idempotencyKey){
  if(!storage||typeof clientId!=='string'||!clientId)return false;
  const pending=readPendingPolicyUpload(storage,clientId);
  if(!pending||pending.idempotencyKey!==idempotencyKey)return false;
  try{storage.removeItem(storageKey(clientId));return true}catch{return false}
}
