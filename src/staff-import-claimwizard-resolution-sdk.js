import {clientAssetId as uuid,closedAssetObject as closed} from './staff-client-asset-sdk.js';

const version=n=>Number.isInteger(n)&&n>=1&&n<=2147483647;
const ordinal=n=>version(n)&&n<=100;
const targetKeys=['targetProposalId','targetBatchId','targetBatchVersion'];
const cut=[...targetKeys,'targetRowNumber','targetSnapshotGeneration','targetCheckpointVersion'];
export const receiptTimestamp=v=>typeof v==='string'&&/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(?:\.\d{1,6})?(?:Z|[+-]\d\d:\d\d)$/.test(v)
  &&Number.isFinite(Date.parse(v))&&new Date(v.slice(0,10)+'T00:00:00Z').toISOString().slice(0,10)===v.slice(0,10);
function resolutionPath(ref){
  if(!closed(ref,['proposalId','batchId','rowNumber'])||!uuid(ref.proposalId)||!uuid(ref.batchId)||!ordinal(ref.rowNumber))
    throw TypeError('Invalid omitted row reference.');
  return '/v1/import-center/provider-sync-proposals/'+ref.proposalId+'/reconciliation/rows/'+ref.rowNumber+'/resolution?'+new URLSearchParams({batchId:ref.batchId});
}
function correctionPath(ref){
  if(!closed(ref,['proposalId','rowNumber'])||!uuid(ref.proposalId)||!ordinal(ref.rowNumber))throw TypeError('Invalid recorded exception reference.');
  return '/v1/import-center/provider-sync-proposals/'+ref.proposalId+'/rows/'+ref.rowNumber+'/exception/correction';
}
function linkMethods({read,write,request,pathFor,pending,complete,actor,at,pendingReasons}){
  const fields=[...cut,actor,at];
  function project(v,ref){
    if(!closed(v,[...Object.keys(ref),'state',...fields,...(pendingReasons?['pendingReason']:[])])||Object.keys(ref).some(k=>v[k]!==ref[k])
      ||![pending,complete].includes(v.state))throw Error('Invalid historical row receipt.');
    if(v.state===pending){
      if(fields.some(k=>v[k]!==null)||pendingReasons&&!pendingReasons.includes(v.pendingReason))throw Error('Invalid pending row receipt.');
    }else if(pendingReasons&&v.pendingReason!==null||!uuid(v.targetProposalId)||v.targetProposalId===ref.proposalId||!uuid(v.targetBatchId)||v.targetBatchId===ref.batchId||!uuid(v[actor])
      ||!ordinal(v.targetRowNumber)||!version(v.targetBatchVersion)||!version(v.targetCheckpointVersion)||!version(v.targetSnapshotGeneration)
      ||!receiptTimestamp(v[at]))throw Error('Invalid verified row receipt.');
    return Object.freeze({...v});
  }
  return {
    project,
    async get(ref,{signal}={}){
      const path=pathFor(ref);
      return request(async s=>project(await read(path,s),ref),signal);
    },
    async put(ref,target,{signal}={}){
      const path=pathFor(ref);
      if(typeof write!=='function'||!closed(target,targetKeys)||!uuid(target.targetProposalId)||target.targetProposalId===ref.proposalId
        ||!uuid(target.targetBatchId)||target.targetBatchId===ref.batchId||!version(target.targetBatchVersion))throw TypeError('Invalid reviewed link target.');
      const body=Object.freeze({...target});
      return request(async s=>{
        const ack=project(await write(path,body,s),ref);
        if(ack.state!==complete||targetKeys.some(k=>ack[k]!==body[k]))throw Error('Mismatched row receipt.');
        return ack;
      },signal);
    }
  };
}
export function claimWizardResolutionMethods({read,writeResolution,writeCorrection,request}){
  const resolution=linkMethods({read,write:writeResolution,request,pathFor:resolutionPath,pending:'unresolved',complete:'resolved',actor:'resolvedBy',at:'resolvedAt'});
  const correction=linkMethods({read,write:writeCorrection,request,pathFor:correctionPath,pending:'pending',complete:'corrected',actor:'correctedBy',at:'correctedAt',pendingReasons:['unusable_source_identity','ambiguous_source_identity','awaiting_verification']});
  return {readResolution:resolution.get,resolveRow:resolution.put,readCorrection:correction.get,correctException:correction.put,
    async readCorrectionTargetStatus(receipt,{signal}={}){
      const ref={proposalId:receipt?.proposalId,rowNumber:receipt?.rowNumber};
      const path=correctionPath(ref)+'/target-status',verified=correction.project(receipt,ref);
      if(verified.state!=='corrected')throw TypeError('A verified correction is required.');
      return request(async s=>{
        const status=await read(path,s);
        if(!closed(status,['proposalId','rowNumber','targetProposalId','targetBatchId','targetRowNumber','verifiedBatchVersion','currentBatchVersion','currentBatchStatus'])
          ||['proposalId','rowNumber','targetProposalId','targetBatchId','targetRowNumber'].some(k=>status[k]!==verified[k])
          ||status.verifiedBatchVersion!==verified.targetBatchVersion||!version(status.currentBatchVersion)
          ||!['applied','reversed'].includes(status.currentBatchStatus)
          ||status.currentBatchVersion!==status.verifiedBatchVersion+(status.currentBatchStatus==='reversed'?1:0))
          throw Object.assign(Error('The target does not match the verified correction.'),{status:409});
        return Object.freeze({...status});
      },signal);
    }
  };
}
