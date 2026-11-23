import{clientAssetId,closedAssetObject}from'./staff-client-asset-sdk.js';
export function createStaffManualDraftSdk({read,write}){
 return Object.freeze({async intent(clientId,documentId,key,mode='read',current=()=>true){
  if(![clientId,documentId,key].every(clientAssetId)||!['read','fence'].includes(mode)||typeof current!=='function')throw TypeError('Invalid manual draft recovery scope.');
  const check=()=>{if(!current())throw Object.assign(Error('Manual draft context changed.'),{status:409})};check();const path='/v1/clients/'+encodeURIComponent(clientId)+'/policy-documents/'+encodeURIComponent(documentId)+'/extraction-draft-intent';
  const row=mode==='read'?await read(path,{'idempotency-key':key}):await write(path+'/cancel',{method:'POST',headers:{'idempotency-key':key},body:{},entity:'document'});check();
  if(!closedAssetObject(row,['clientId','documentId','state','draftId'])||row.clientId!==clientId||row.documentId!==documentId||!['unknown','created','cancelled'].includes(row.state)||!(row.state==='created'?clientAssetId(row.draftId):row.draftId===null))throw Error('Invalid manual draft result.');
  return Object.freeze({state:row.state==='created'?'committed':row.state,recordId:row.draftId});
 }})
}
export function createStaffManualDraftWriteSdk({read,write}){
 return Object.freeze({async intent(clientId,documentId,draftId,kind,version,key,mode='read',current=()=>true){
  if(![clientId,documentId,draftId,key].every(clientAssetId)||!['update','submit','review','apply'].includes(kind)||!Number.isSafeInteger(version)||version<1||version>2147483647||!['read','fence'].includes(mode)||typeof current!=='function')throw TypeError('Invalid Draft write recovery scope.');
  const check=()=>{if(!current())throw Object.assign(Error('Draft write context changed.'),{status:409})};check();const path='/v1/clients/'+encodeURIComponent(clientId)+'/policy-documents/'+encodeURIComponent(documentId)+'/extraction-drafts/'+encodeURIComponent(draftId)+'/write-intent';
  const row=mode==='read'?await read(path+'?kind='+kind+'&version='+version,{'idempotency-key':key}):await write(path+'/cancel',{method:'POST',headers:{'idempotency-key':key},body:{kind,version},entity:'document'});check();
  if(!closedAssetObject(row,['clientId','documentId','draftId','kind','version','state','recordId'])||row.clientId!==clientId||row.documentId!==documentId||row.draftId!==draftId||row.kind!==kind||row.version!==version||!['unknown','legacy','committed','cancelled'].includes(row.state)||!(row.state==='committed'?row.recordId===draftId:row.recordId===null))throw Error('Invalid Draft write result.');
  return Object.freeze({state:row.state,recordId:row.recordId});
 }})
}
export async function prepareStaffManualDraftWrite(body,{current=()=>true,prepare=null}={}){
 const check=()=>{if(!current())throw Object.assign(Error('Draft write context changed.'),{status:409})};check();const payload=structuredClone(body);if(prepare){if(await prepare(payload)!==true)throw Object.assign(Error('Draft write preparation changed.'),{status:409});check()}return{payload,check};
}
