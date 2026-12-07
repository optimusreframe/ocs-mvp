import { clientAssetId as uuid, closedAssetObject as closed } from './staff-client-asset-sdk.js';

const failure = () => Error('The ClaimWizard summary could not be verified.');
const positive = n => Number.isSafeInteger(n) && n >= 1 && n <= 2147483647;
const date = v => typeof v==='string' && /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(?:\.\d{1,6})?(?:Z|[+-]\d\d:\d\d)$/.test(v)
  && Number.isFinite(Date.parse(v)) && new Date(v.slice(0,10)+'T00:00:00Z').toISOString().slice(0,10)===v.slice(0,10);
const nullableDate = v => v===null || date(v);
const validCursor = v => v===null || typeof v==='string' && v.trim()===v && v.length>0 && v.length<=500;
const batchStates=['draft','pending','applied','rejected','cancelled','reversed'];
const sources=['ClaimWizard','Airtable','Google Sheets'];

function statusItem(row) {
  if(!closed(row,['source','status','checkpointVersion','snapshotGeneration','sourceChangedAt','attempt','restartRequest','updatedAt'],['exportClosed'])
    || Object.hasOwn(row,'exportClosed') && (row.exportClosed!==true || row.source!=='ClaimWizard' || row.status!=='ready')
    || !sources.includes(row.source) || !['ready','source_changed'].includes(row.status)
    || !positive(row.checkpointVersion) || !positive(row.snapshotGeneration) || !date(row.updatedAt) || !nullableDate(row.sourceChangedAt)
    || row.status==='source_changed' && row.sourceChangedAt===null) throw failure();
  const a=row.attempt, restart=row.restartRequest;
  if(!closed(a,['count','result','startedAt','finishedAt']) || !Number.isSafeInteger(a.count) || a.count<0
    || !['never_run','running','succeeded','failed','source_changed'].includes(a.result)
    || !nullableDate(a.startedAt) || !nullableDate(a.finishedAt)
    || (a.result==='never_run')!==(a.startedAt===null) || (['never_run','running'].includes(a.result))!==(a.finishedAt===null)) throw failure();
  if(restart!==null && (!closed(restart,['id','source','expectedCheckpointVersion','status','completedGeneration','requestedAt','updatedAt','externalServices'])
    || !uuid(restart.id) || restart.source!==row.source || !positive(restart.expectedCheckpointVersion)
    || !['pending','completed','superseded'].includes(restart.status) || !(restart.completedGeneration===null || positive(restart.completedGeneration))
    || !date(restart.requestedAt) || !date(restart.updatedAt) || restart.externalServices!==false)) throw failure();
  return Object.freeze({source:row.source,status:row.status,checkpointVersion:row.checkpointVersion,snapshotGeneration:row.snapshotGeneration,
    sourceChangedAt:row.sourceChangedAt,updatedAt:row.updatedAt,attempt:Object.freeze({...a}),
    ...(row.exportClosed?{exportClosed:true}:{}),restartState:restart?.status??null});
}
function projectStatus(page) {
  if(!closed(page,['items']) || !Array.isArray(page.items) || page.items.length>3) throw failure();
  const rows=page.items.map(statusItem);
  if(new Set(rows.map(r=>r.source)).size!==rows.length) throw failure();
  return rows.find(r=>r.source==='ClaimWizard')??null;
}
function projectProposal(row) {
  if(!closed(row,['id','source','checkpointVersion','snapshotGeneration','itemCount','status','createdAt','conversion'])
    || !uuid(row.id) || row.source!=='ClaimWizard' || !positive(row.checkpointVersion) || !positive(row.snapshotGeneration)
    || !positive(row.itemCount) || row.itemCount>100 || !['pending_review','stale'].includes(row.status) || !date(row.createdAt)) throw failure();
  const b=row.conversion;
  if(b!==null && (!closed(b,['batchId','status','version','itemCount','updatedAt','decidedAt']) || !uuid(b.batchId)
    || !batchStates.includes(b.status) || !positive(b.version) || !positive(b.itemCount) || b.itemCount>row.itemCount
    || !date(b.updatedAt) || !nullableDate(b.decidedAt))) throw failure();
  return Object.freeze({...row,id:row.id.toLowerCase(),conversion:b && Object.freeze({...b,batchId:b.batchId.toLowerCase()})});
}
function projectPage(page,selection) {
  if(!closed(page,['items','nextCursor']) || !Array.isArray(page.items) || page.items.length>25
    || !validCursor(page.nextCursor) || (!page.items.length && page.nextCursor!==null)) throw failure();
  const items=page.items.map(projectProposal);
  if(selection==='partial'&&items.some(row=>!row.conversion||row.conversion.itemCount>=row.itemCount))throw failure();
  if(new Set(items.map(row=>row.id)).size!==items.length) throw failure();
  return Object.freeze({items:Object.freeze(items),nextCursor:page.nextCursor});
}
export function claimWizardImportReads({read,request,previewProposal,restartGeneration}) {
  async function preview(input,forConversion){
      if(!closed(input,['proposal'],['signal']) || typeof previewProposal!=='function') throw TypeError('Invalid ClaimWizard preview request.');
      const proposal=projectProposal(input.proposal);
      if(proposal.status!=='pending_review' || proposal.conversion!==null) throw Object.assign(failure(),{status:412});
      return request(async active=>{
        const {projectClaimWizardPreview,projectClaimWizardConversionPreview}=await import('./staff-import-claimwizard-preview.js');
        active.throwIfAborted();
        let response;
        try { response=await previewProposal(proposal.id,proposal.checkpointVersion,active); }
        catch(error) {
          active.throwIfAborted();
          const safe=Error('The ClaimWizard preview could not be read.');
          if(Number.isInteger(error?.status) && error.status>=400 && error.status<=599) safe.status=error.status;
          throw safe;
        }
        active.throwIfAborted();
        return forConversion?projectClaimWizardConversionPreview(response,proposal):projectClaimWizardPreview(response,proposal);
      },input.signal);
  }
  return {
    previewClaimWizardProposal:(input={})=>preview(input,false),
    readClaimWizardConversionPreview:(input={})=>preview(input,true),
    async readClaimWizardReconciliation(input={}) {
      if(!closed(input,['proposal'],['signal']))throw TypeError('An exact converted proposal is required.');
      const proposal=projectProposal(input.proposal);
      if(!proposal.conversion)throw TypeError('A linked batch is required.');
      const path='/v1/import-center/provider-sync-proposals/'+proposal.id+'/reconciliation?'+new URLSearchParams({batchId:proposal.conversion.batchId});
      return request(async active=>{
        const {projectClaimWizardReconciliation}=await import('./staff-import-claimwizard-reconciliation.js');
        active.throwIfAborted();
        const response=await read(path,active);
        active.throwIfAborted();
        return projectClaimWizardReconciliation(response,proposal);
      },input.signal);
    },
    readClaimWizardStatus(input={}) {
      if(!closed(input,[],['signal'])) throw TypeError('Invalid ClaimWizard status request.');
      const {signal}=input;
      return request(async active=>projectStatus(await read('/v1/import-center/provider-sync-status',active,{'x-ocs-export-closure':'1'})),signal);
    },
    requestClaimWizardGeneration({checkpointVersion,signal}) {
      if(!positive(checkpointVersion)) throw TypeError('A verified checkpoint version is required.');
      return request(async active=>{
        const row=await restartGeneration(checkpointVersion,active);
        if(!closed(row,['id','source','expectedCheckpointVersion','status','completedGeneration','requestedAt','updatedAt','externalServices'])
          || !uuid(row.id) || row.source!=='ClaimWizard' || row.expectedCheckpointVersion!==checkpointVersion
          || row.status!=='pending' || row.completedGeneration!==null || !date(row.requestedAt) || !date(row.updatedAt)
          || row.externalServices!==false) throw failure();
        return Object.freeze({id:row.id,checkpointVersion,status:row.status});
      },signal);
    },
    listClaimWizardProposals(input={}) {
      if(!closed(input,[],['cursor','signal','selection'])||input.selection!==undefined&&!['partial','exceptions','pending_exceptions','corrected_exceptions'].includes(input.selection)) throw TypeError('Invalid ClaimWizard proposal request.');
      const {cursor=null,selection,signal}=input;
      if(!validCursor(cursor)) throw TypeError('Invalid proposal cursor.');
      const q=new URLSearchParams({source:'ClaimWizard',limit:'25'});
      if(selection!==undefined)q.set('selection',selection);
      if(cursor!==null) q.set('cursor',cursor);
      return request(async active=>projectPage(await read('/v1/import-center/provider-sync-proposal-summaries?'+q,active),selection),signal);
    },
  };
}
