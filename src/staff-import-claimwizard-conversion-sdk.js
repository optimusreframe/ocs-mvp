import {clientAssetId as uuid,closedAssetObject as closed} from './staff-client-asset-sdk.js';

const version=n=>Number.isSafeInteger(n)&&n>0&&n<=2147483647;
const invalid=()=>{throw TypeError('Invalid reviewed ClaimWizard conversion.');};
const versions=['checkpointVersion','snapshotGeneration','mappingVersion'];
export function validConversionReference(ref) {
  return closed(ref,['proposalId','key',...versions,'itemCount']) && uuid(ref.proposalId) && uuid(ref.key)
    && versions.every(k=>version(ref[k])) && version(ref.itemCount) && ref.itemCount<=100;
}
export function conversionBody(ref,rows) {
  if(!validConversionReference(ref)||!Array.isArray(rows)||rows.length!==ref.itemCount)invalid();
  const seen=new Set();
  const decisions=rows.map(row=>{
    if(!version(row?.rowNumber)||row.rowNumber>100||seen.has(row.rowNumber))invalid();
    seen.add(row.rowNumber);
    if(row.clientDecision==='match_existing'){
      if(!closed(row,['rowNumber','clientDecision','clientId','clientVersion'])||!uuid(row.clientId)||!version(row.clientVersion))invalid();
    }else if(!closed(row,['rowNumber','clientDecision'])||row.clientDecision!=='create_new')invalid();
    return Object.freeze({...row});
  });
  return Object.freeze({...Object.fromEntries(versions.map(k=>[k,ref[k]])),rows:Object.freeze(decisions)});
}
export function projectConversionReceipt(value,ref) {
  if(!validConversionReference(ref)||!closed(value,['proposalId','state','batchId',...versions,'itemCount'])
    ||value.proposalId!==ref.proposalId || !['unknown','created','cancelled'].includes(value.state))invalid();
  if(value.state==='created'){
    if(!uuid(value.batchId)||![...versions,'itemCount'].every(k=>value[k]===ref[k]))invalid();
  }else if(!['batchId',...versions,'itemCount'].every(k=>value[k]===null))invalid();
  return Object.freeze({...value});
}
export function claimWizardConversionMethods({read,write,request}) {
  const path=ref=>'/v1/import-center/provider-sync-proposals/'+ref.proposalId;
  return {
    async convertReviewed(ref,rows,{signal}={}){
      const body=conversionBody(ref,rows);
      const result=await request(s=>write(path(ref)+'/convert-reviewed',{method:'POST',body,
        headers:{'if-match':'"'+ref.checkpointVersion+'"','idempotency-key':ref.key}},s),signal);
      const receipt=projectConversionReceipt(result,ref);
      if(receipt.state!=='created')invalid();
      return receipt;
    },
    async cancelConversionIntent(ref,{signal}={}){
      if(!validConversionReference(ref))invalid();
      const result=await request(s=>write(path(ref)+'/conversion-intent/cancel',{method:'POST',body:{},
        headers:{'idempotency-key':ref.key}},s),signal);
      const receipt=projectConversionReceipt(result,ref);
      if(receipt.state==='unknown')invalid();
      return receipt;
    },
    async conversionIntent(ref,{signal}={}){
      if(!validConversionReference(ref))invalid();
      const result=await request(s=>read(path(ref)+'/conversion-intent',{'idempotency-key':ref.key},s),signal);
      return projectConversionReceipt(result,ref);
    }
  };
}
