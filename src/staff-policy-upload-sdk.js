import{clientAssetId,closedAssetObject}from'./staff-client-asset-sdk.js';
export function createStaffPolicyUploadSdk({read,write}){
 return Object.freeze({async intent(clientId,key,mode='read',current=()=>true){
  if(!clientAssetId(clientId)||!clientAssetId(key)||!['read','fence'].includes(mode)||typeof current!=='function')throw TypeError('Invalid policy upload recovery scope.');
  const check=()=>{if(!current())throw Object.assign(Error('Policy upload context changed.'),{status:409})};check();
  const path='/v1/clients/'+encodeURIComponent(clientId)+'/policy-upload-intent';
  const row=mode==='read'?await read(path,{'idempotency-key':key}):await write(path+'/cancel',{method:'POST',headers:{'idempotency-key':key},body:{},entity:'document'});check();
  if(!closedAssetObject(row,['clientId','state','documentId'])||row.clientId!==clientId||!['unknown','created','cancelled'].includes(row.state)||!(row.state==='created'?clientAssetId(row.documentId):row.documentId===null))throw Error('Invalid policy upload result.');
  return Object.freeze({state:row.state==='created'?'committed':row.state,recordId:row.documentId});
 }})
}
