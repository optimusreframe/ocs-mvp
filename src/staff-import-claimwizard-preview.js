import { clientAssetId, closedAssetObject as closed } from './staff-client-asset-sdk.js';
import { importPreviewStatuses } from './staff-import-preview-sdk.js';

const text=(value,limit)=>typeof value==='string' && value.length<=limit;
const version=value=>Number.isInteger(value) && value>=1 && value<=2147483647;
const list=(value,limit,validate)=>Array.isArray(value) && value.length<=limit && Array.from(value).every(validate);
const scalar=value=>text(value,2000) || Number.isFinite(value) || typeof value==='boolean';
const fieldKey=value=>typeof value==='string' && /^[a-z][a-z0-9_]{1,47}$/.test(value);
const invalid=()=>Error('The ClaimWizard preview could not be verified.');

function validCustomFields(entity) {
  const fields=entity.customFields;
  if(!fields || typeof fields!=='object' || ![Object.prototype,null].includes(Object.getPrototypeOf(fields))) return false;
  const keys=Reflect.ownKeys(fields);
  return keys.length<=50 && keys.every(key=>fieldKey(key) && scalar(Object.getOwnPropertyDescriptor(fields,key)?.value))
    && list(entity.customFieldReview,50,row=>closed(row,['fieldKey','label','fieldType','required','canEdit','status','value'])
      && fieldKey(row.fieldKey) && text(row.label,80) && ['text','number','date','boolean','select'].includes(row.fieldType)
      && typeof row.required==='boolean' && typeof row.canEdit==='boolean'
      && ['valid','read_only','empty','missing_required','invalid'].includes(row.status) && (row.value===null || scalar(row.value)));
}

function validMortgage(value) {
  return value===null || (closed(value,['lenderName','loanStatus','escrowStatus','lastVerifiedOn'])
    && text(value.lenderName,160) && ['active','paid_off','unknown'].includes(value.loanStatus)
    && ['escrowed','not_escrowed','unknown'].includes(value.escrowStatus)
    && (value.lastVerifiedOn===null || text(value.lastVerifiedOn,10)));
}

function classify(row,index) {
  if(!closed(row,['rowNumber','sourceRecordId','sourceVersion','status','existingReference','issues','client','property','claim','policyholders','mortgage'],['versionComparison'])
    || row.rowNumber!==index+1 || !importPreviewStatuses.includes(row.status) || !text(row.sourceRecordId,128)
    || !(row.sourceVersion===null || text(row.sourceVersion,128)) || !(row.existingReference===null || text(row.existingReference,500))
    || !list(row.issues,256,issue=>text(issue,4000)) || !list(row.policyholders,10,name=>text(name,200)) || !validMortgage(row.mortgage)) throw invalid();
  const {client,claim,property}=row;
  if(!closed(client,['displayName','customFields','customFieldReview']) || !text(client.displayName,160) || !validCustomFields(client)
    || !closed(claim,['claimNumber','customerName','lossDate','lossType','region','customFields','customFieldReview'])
    || !text(claim.claimNumber,120) || !text(claim.customerName,160) || !text(claim.lossDate,10) || !text(claim.region,2)
    || !['','water','mold','wind','hurricane','fire','other'].includes(claim.lossType) || !validCustomFields(claim)
    || !closed(property,['addressLine1','city','region','postalCode']) || !text(property.addressLine1,200)
    || !text(property.city,100) || !text(property.region,2) || !text(property.postalCode,16)) throw invalid();
  const projected={rowNumber:row.rowNumber,status:row.status};
  if(Object.hasOwn(row,'versionComparison')){
    const comparison=row.versionComparison;
    if(!closed(comparison,['relation','batchStatus']) || !['same','changed','unknown'].includes(comparison.relation)
      || !['applied','reversed'].includes(comparison.batchStatus) || (!row.sourceVersion && comparison.relation!=='unknown')) throw invalid();
    projected.versionComparison=Object.freeze({relation:comparison.relation,batchStatus:comparison.batchStatus});
  }
  return Object.freeze(projected);
}

// A provider preview contains private candidate data. Only its verified classification
// leaves this boundary. Source identifiers can repeat in a legitimately conflicting page.
export function projectClaimWizardPreview(value,proposal) {
  if(!closed(value,['source','synthetic','externalServices','mappingVersion','mappedFieldVersions','rows','counts','importableCount','requiresReview'])
    || value.source!=='ClaimWizard' || value.synthetic!==true || value.externalServices!==false || !version(value.mappingVersion)
    || !list(value.mappedFieldVersions,50,field=>closed(field,['id','version']) && clientAssetId(field.id) && version(field.version))
    || new Set(value.mappedFieldVersions.map(field=>field.id.toLowerCase())).size!==value.mappedFieldVersions.length
    || !Array.isArray(value.rows) || value.rows.length!==proposal.itemCount || !closed(value.counts,importPreviewStatuses)) throw invalid();
  const rows=Array.from(value.rows,classify);
  const counts=Object.fromEntries(importPreviewStatuses.map(status=>[status,0]));
  for(const row of rows) counts[row.status]++;
  if(importPreviewStatuses.some(status=>value.counts[status]!==counts[status]) || value.importableCount!==counts.new_candidate
    || value.requiresReview!==counts.existing_match+counts.conflict+counts.invalid) throw invalid();
  return Object.freeze({
    proposalId:proposal.id, source:value.source, checkpointVersion:proposal.checkpointVersion,
    snapshotGeneration:proposal.snapshotGeneration, mappingVersion:value.mappingVersion, itemCount:rows.length,
    counts:Object.freeze(counts), importableCount:value.importableCount, requiresReview:value.requiresReview,
    rows:Object.freeze(rows),
  });
}

// Only the explicit client-decision editor needs identification of eligible candidates.
export function projectClaimWizardConversionPreview(value,proposal) {
  const preview=projectClaimWizardPreview(value,proposal);
  const rows=preview.rows.map(row=>{
    if(row.status!=='new_candidate')return row;
    const {claim,client}=value.rows[row.rowNumber-1];
    if(!claim.claimNumber.trim()||!client.displayName.trim())throw invalid();
    return Object.freeze({...row,claimNumber:claim.claimNumber,proposedClient:client.displayName});
  });
  return Object.freeze({...preview,rows:Object.freeze(rows)});
}
