import {closedAssetObject as closed} from './staff-client-asset-sdk.js';
import {importPreviewStatuses} from './staff-import-preview-sdk.js';

export function projectClaimWizardReconciliation(value,proposal) {
  const invalid=()=>Error('The historical conversion evidence could not be verified.');
  if(!closed(value,['proposalId','batchId','source','batchStatus','batchVersion','evidence','proposalItemCount','includedCount','omittedCount','rows'])
    || !['captured','counts_only'].includes(value.evidence) || !Array.isArray(value.rows))throw invalid();
  const batch=proposal.conversion;
  if(value.proposalId!==proposal.id || value.batchId!==batch.batchId || value.source!==proposal.source
    || value.batchStatus!==batch.status || value.batchVersion!==batch.version || value.proposalItemCount!==proposal.itemCount
    || value.includedCount!==batch.itemCount || value.omittedCount!==proposal.itemCount-batch.itemCount)
    throw Object.assign(invalid(),{status:412});
  if(value.rows.length!==(value.evidence==='captured'?value.proposalItemCount:0))throw invalid();
  const rows=Array.from(value.rows,(row,i)=>{
    if(!closed(row,['rowNumber','status','included']) || row.rowNumber!==i+1 || !importPreviewStatuses.includes(row.status)
      || typeof row.included!=='boolean' || row.included&&row.status!=='new_candidate')throw invalid();
    return Object.freeze({...row});
  });
  if(value.evidence==='captured'&&rows.filter(r=>r.included).length!==value.includedCount)throw invalid();
  return Object.freeze({...value,rows:Object.freeze(rows)});
}
