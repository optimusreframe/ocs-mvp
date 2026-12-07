import { projectImportReadPage, staffImportFilters } from './staff-import-center-sdk.js';

export function linkedImportReference(row, filters, cursor, pageCount) {
  return Object.freeze({batchId:row.batchId,source:row.source,sourceRecordId:row.sourceRecordId,claimId:row.claimId,
    filters:staffImportFilters('records',filters),cursor,pageCount});
}
export function matchesLinkedImport(row, ref) {
  return row.batchId===ref.batchId && row.source===ref.source && row.sourceRecordId===ref.sourceRecordId
    && row.claimId===ref.claimId && !row.reversed;
}
export function linkedImportFocus(ref) {
  return 'claim-'+ref.batchId+'-'+ref.sourceRecordId;
}
// The lineage identifies a link. The claim summary supplies the current client
// identity used by the task and document panels.
export async function readLinkedImportClaim(client,ref,signal,current) {
  const assertCurrent=()=>{if(signal.aborted || !current()) throw Error('Import navigation retired');};
  const sdk=client.importCenter();
  async function link() {
    assertCurrent();
    const page=projectImportReadPage(await sdk.listRecords({...ref.filters,cursor:ref.cursor,signal}),'records',ref.filters);
    assertCurrent();
    const row=page.items.find(item=>matchesLinkedImport(item,ref));
    if(!row)throw Object.assign(Error('Import link unavailable'),{status:404});
    return row;
  }
  await link();
  const claim=await client.read(ref.claimId);
  assertCurrent();
  if(claim.id!==ref.claimId || !claim.clientId)throw Error('Claim identity changed');
  const row=await link();
  return {claim,selectedNumber:row.claimNumber||claim.id};
}
