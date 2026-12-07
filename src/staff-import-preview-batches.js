import {normalizeClaimNumber} from '../packages/ocs-domain/src/import-preview.js';
import {closedAssetObject as closed,clientAssetId as uuid} from './staff-client-asset-sdk.js';

const freeze = Object.freeze;
export const validSourceId = id => typeof id === 'string' && /^[A-Za-z0-9._:-]{1,128}$/.test(id);
const invalid = () => {throw Error('Invalid import batch reconciliation.');};

export function projectBatchMatches(value, ids) {
  if (!closed(value,['matches','unmatchedSourceRecordIds']) || !Array.isArray(value.matches) || value.matches.length > 100 || !Array.isArray(value.unmatchedSourceRecordIds)) invalid();
  const expected = new Set(ids), batches = new Set(), found = new Set();
  const matches = value.matches.map(match => {
    if (!closed(match,['batchId','source','status','itemCount','createdAt','sourceRecordIds']) || !uuid(match.batchId) || batches.has(match.batchId) ||
        match.source !== 'ClaimWizard' || !['draft','pending','applied','reversed'].includes(match.status) ||
        !Number.isSafeInteger(match.itemCount) || match.itemCount < 1 || match.itemCount > 100 ||
        typeof match.createdAt !== 'string' || !Number.isFinite(Date.parse(match.createdAt)) ||
        !Array.isArray(match.sourceRecordIds) || !match.sourceRecordIds.length || match.sourceRecordIds.length > match.itemCount ||
        new Set(match.sourceRecordIds).size !== match.sourceRecordIds.length || match.sourceRecordIds.some(id => !expected.has(id))) invalid();
    batches.add(match.batchId);
    match.sourceRecordIds.forEach(id => found.add(id));
    return freeze({batchId:match.batchId,status:match.status,sourceRecordIds:freeze([...match.sourceRecordIds])});
  });
  for (const id of value.unmatchedSourceRecordIds) {
    if (!expected.has(id) || found.has(id)) invalid();
    found.add(id);
  }
  if (found.size !== expected.size) invalid();
  return freeze(matches);
}

export function countFileIdentities(rows, mapping) {
  const sourceIds = new Map(), claimNumbers = new Map();
  function record(index,key,number){
    if(key===null)return;
    const group=index.get(key);
    if(!group)index.set(key,{first:number,second:null});
    else if(group.second===null)group.second=number;
  }
  for (const [i,row] of rows.entries()) {
    if(mapping.sourceRecordId)record(sourceIds,row[mapping.sourceRecordId]?.trim() || null,i+1);
    if(mapping.claimNumber)record(claimNumbers,normalizeClaimNumber(row[mapping.claimNumber]),i+1);
  }
  return {sourceIds,claimNumbers};
}

export function reviewFileBatch(preview, start, identities, matches) {
  const counts = {...preview.counts};
  const rows = preview.rows.map(row => {
    const fileRowNumber=start+row.rowNumber;
    const duplicates=[];
    for(const [label,group] of [
      ['Identificador de origen',identities.sourceIds.get(row.sourceRecordId)],
      ['Número de expediente',identities.claimNumbers.get(normalizeClaimNumber(row.claimNumber))]
    ]){
      if(group?.second){
        const other=group.first===fileRowNumber?group.second:group.first;
        duplicates.push(label+' repetido en la fila '+other+' del archivo.');
      }
    }
    const related = matches.filter(match => match.sourceRecordIds.includes(row.sourceRecordId));
    const reserved = related.some(match => ['draft','pending','applied'].includes(match.status));
    const status = row.status === 'new_candidate' && (duplicates.length || reserved) ? 'conflict' : row.status;
    counts[row.status]--;
    counts[status]++;
    return freeze({...row,status,fileRowNumber,issues:freeze([...row.issues,...duplicates,
      ...related.map(match => 'Lote '+match.batchId+' · '+match.status)])});
  });
  return freeze({...preview,rows:freeze(rows),counts:freeze(counts),importableCount:counts.new_candidate,requiresReview:counts.conflict+counts.invalid+counts.existing_match});
}
