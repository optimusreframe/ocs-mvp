import {absenceComparison} from './staff-import-claimwizard-absences.js';
import {claimWizardExceptions} from './staff-import-claimwizard-exception.js';
import {claimWizardExceptionCorrection,claimWizardRowResolution} from './staff-import-claimwizard-resolution.js';
import {claimWizardConversion} from './staff-import-claimwizard-conversion.js';
import {claimWizardProposalPreviewable} from './staff-import-claimwizard-preview-scope.js';
import {linkedImportReference,matchesLinkedImport} from './staff-import-claim-reference.js';
import {importBatchReviewReference,projectImportBatchReview} from './staff-import-batch-review.js';
import {clientAssetId as uuid} from './staff-client-asset-sdk.js';
import {staffImportFilters,projectImportReadPage,importReadIdentity} from './staff-import-center-sdk.js';
const required=['agency.access.manage','clients.read','claims.read'];
export function createStaffImportCenterController({client,getContext,getStorage,isActive=()=>true,onChange=()=>{},onAuthError=()=>{},timeoutMs=15000}={}){
 if(typeof client?.importCenter!=='function'||typeof client?.readCapabilitiesSnapshot!=='function'||typeof getContext!=='function'||!Number.isInteger(timeoutMs)||timeoutMs<1||timeoutMs>30000)throw TypeError('A bounded current Staff import workspace is required.');
 const auth=getContext(),agency=auth?.selectedAgency,identity={agencyId:agency?.agencyId,membershipId:agency?.membershipId,role:agency?.role},sdk=client.importCenter();if(!uuid(identity.agencyId)||!uuid(identity.membershipId))throw TypeError('An exact agency membership is required.');
 let alive=true,epoch=0,expired=0,abort=null,busy=false,authorized=false,mode='batches',phase='idle',error='',items=[],cursor=null,preview=null,review=null;
 let recordPages=new WeakMap(),recordPageCount=0,openingLink=false;
 let provider=null,providerSelection='all',providerPath=[],scopeRevision=null,providerPreview=null,previewingProvider=false;
 let generation=null,mortgageVisible=false;
 const absences=absenceComparison({sdk,run,checkAccess:checkProviderAccess,
   context:()=>({ready:current()&&authorized&&mode==='claimwizard'&&phase==='ready'&&!busy,visible:mortgageVisible,head:provider?.status})});
 let reconciling=null,reconciliation=null,canWrite=false;
 async function checkProviderAccess(t,write){
   if(!active(t)||!await permission(t))return false;
   if(!provider||scopeRevision!==provider.scope||write&&!canWrite)throw Object.assign(Error('Import access changed.'),{status:403});
   return true;
 }
 const conversion=typeof client.importDrafts==='function'?claimWizardConversion({client,getContext,getStorage,run,
   context:()=>({current:current(),busy,ready:mode==='claimwizard'&&phase==='ready'&&authorized,canWrite,preview:providerPreview}),
   checkAccess:checkProviderAccess,verifyPreview:verifyConversionPreview}):null;
 const resolution=claimWizardRowResolution({sdk,run,checkAccess:checkProviderAccess,
   context:()=>({current:current(),ready:mode==='claimwizard'&&phase==='ready'&&authorized&&!busy,canWrite,panel:reconciliation})});
 const exceptions=claimWizardExceptions({sdk,run,checkAccess:checkProviderAccess,verifyPreview:(t,s)=>verifyConversionPreview(t,s,false),
   context:()=>({current:current(),ready:mode==='claimwizard'&&phase==='ready'&&authorized&&!busy,canWrite,items,preview:providerPreview})});
 const correction=claimWizardExceptionCorrection({sdk,run,checkAccess:checkProviderAccess,
   context:()=>({current:current(),ready:mode==='claimwizard'&&phase==='ready'&&authorized&&!busy,canWrite,panel:exceptions.historyPanel})});
 let draft={batches:staffImportFilters('batches'),records:staffImportFilters('records')},applied={...draft};const seen=new Set();
 function clear(reset=false){generation=null;absences.clear();mortgageVisible=false;correction.clear();exceptions.clear();resolution.clear();reconciling=reconciliation=null;conversion?.clear();canWrite=false;recordPages=new WeakMap();recordPageCount=0;openingLink=false;provider=null;providerPath=[];providerPreview=null;previewingProvider=false;items=[];cursor=null;preview=null;review=null;seen.clear();if(reset){providerSelection='all';draft={batches:staffImportFilters('batches'),records:staffImportFilters('records')};applied={...draft};}}
 function current(){if(alive&&(!isActive()||getContext()!==auth||auth?.mode!=='workspace-unavailable'||auth.selectedAgency!==agency||Object.entries(identity).some(([key,value])=>agency[key]!==value))){alive=false;epoch++;abort?.abort();busy=authorized=false;clear(true);phase='unavailable';}return alive;}
 const owned=t=>current()&&epoch===t,active=t=>owned(t)&&expired!==t,emit=()=>{if(current())onChange();};
 async function permission(t){const caps=await client.readCapabilitiesSnapshot();if(!active(t))return false;if(caps?.role!==identity.role||!required.every(cap=>caps?.capabilities?.includes(cap)))throw Object.assign(Error('Current import read access is unavailable.'),{status:caps?.role!==identity.role?401:403});mortgageVisible=caps.accessPolicy?.mortgageVisibility==='visible';canWrite=['clients.write','claims.write'].every(k=>caps.capabilities.includes(k));scopeRevision=JSON.stringify([caps.accessPolicyVersion??null,caps.accessPolicy?.claimScope??null,caps.accessPolicy?.mortgageVisibility??null]);authorized=true;return true;}
 async function run(fn){
  if(!current()||busy)return false;const t=++epoch;abort?.abort();abort=new AbortController();const cycle=abort,signal=cycle.signal;busy=true;authorized=false;error='';let rejectAbort;const interrupted=new Promise((_,reject)=>{rejectAbort=reject;}),onAbort=()=>rejectAbort(Object.assign(Error('Import cycle cancelled or timed out.'),{name:'AbortError'}));signal.addEventListener('abort',onAbort,{once:true});const timer=setTimeout(()=>{expired=t;cycle.abort();},timeoutMs);emit();
  try{return await Promise.race([Promise.resolve().then(()=>active(t)&&!signal.aborted?fn(t,signal):false),interrupted]);}
  catch(e){if(owned(t)){clear([401,403].includes(e?.status));authorized=false;phase='error';error=[401,403].includes(e?.status)?'denied':[400,409,412].includes(e?.status)||e?.code==='IMPORT_READ_CHANGED'?'changed':'readError';if(e?.status===401)try{void Promise.resolve(onAuthError(e)).catch(()=>{});}catch{}}return false;}
  finally{clearTimeout(timer);signal.removeEventListener('abort',onAbort);if(owned(t)){busy=false;emit();}}
 }
 const proposalPage=(selection,cursor,signal)=>sdk.listClaimWizardProposals({cursor,signal,...(selection==='all'?{}:{selection})});
 function providerQuery(direction='first') {
  if(!current() || busy || mode!=='claimwizard') return Promise.resolve(false);
  const prior=providerPath, after=direction==='next'?cursor:direction==='previous'?prior.at(-2)?.cursor:direction==='current'?prior.at(-1)?.cursor:null;
  if((direction==='next' && !after) || (direction==='previous' && prior.length<2)) return Promise.resolve(false);
  const ancestors=direction==='next'?prior:direction==='previous'?prior.slice(0,-2):direction==='current'?prior.slice(0,-1):[];
  const previous=provider,selection=providerSelection;
  clear();phase='loading';
  return run(async(ticket,signal)=>{
    if(!await permission(ticket)) return false;
    const scope=scopeRevision;
    const [status,page]=await Promise.all([sdk.readClaimWizardStatus({signal}),proposalPage(selection,after,signal)]);
    if(!active(ticket) || !await permission(ticket)) return false;
    const identity=JSON.stringify(status);
    const oldIds=new Set(ancestors.flatMap(entry=>entry.ids));
    if(scopeRevision!==scope || (direction!=='first' && (previous?.scope!==scope || previous.identity!==identity || previous.selection!==selection))
      || page.items.some(row=>oldIds.has(row.id))
      || (page.nextCursor && (page.nextCursor===after || ancestors.some(entry=>entry.cursor===page.nextCursor)))) {
      throw Object.assign(Error('ClaimWizard source or page changed.'),{code:'IMPORT_READ_CHANGED'});
    }
    providerPath=[...ancestors,{cursor:after,ids:page.items.map(row=>row.id)}];
    provider={status,scope,identity,selection};
    items=page.items;cursor=page.nextCursor;phase='ready';return true;
  });
 }
 function closedHead(status){
   return status?.source==='ClaimWizard' && status.status==='ready' && status.exportClosed===true && status.restartState!=='pending';
 }
 function generationAction(confirm){
   if(!current()||busy||!authorized||mode!=='claimwizard'||phase!=='ready'||!closedHead(provider?.status)
     ||(confirm?generation?.phase!=='prepared':generation!==null))return Promise.resolve(false);
   const head=provider.status;
   return run(async(ticket,signal)=>{
     if(!await checkProviderAccess(ticket,false))return false;
     const fresh=await sdk.readClaimWizardStatus({signal});
     if(!await checkProviderAccess(ticket,false))return false;
     if(!closedHead(fresh)||fresh.checkpointVersion!==head.checkpointVersion||fresh.snapshotGeneration!==head.snapshotGeneration)
       throw Object.assign(Error('The closed generation changed.'),{status:412});
     if(confirm){
       const receipt=await sdk.requestClaimWizardGeneration({checkpointVersion:head.checkpointVersion,signal});
       if(!await checkProviderAccess(ticket,false))return false;
       generation={phase:'requested',receipt};
     }else generation={phase:'prepared'};
     return true;
   });
 }
 function loadReconciliation(row,filter){
  if(mode!=='claimwizard'||!current()||busy||!items.includes(row)||!row.conversion||providerPreview||!['all','included','omitted'].includes(filter)
    ||(filter!=='all'&&(reconciliation?.row!==row||reconciliation.value.evidence!=='captured')))return Promise.resolve(false);
  const owner=provider;
  resolution.clear();reconciliation=null;reconciling=row.id;
  return run(async(ticket,signal)=>{
    async function allowed(){
      if(!active(ticket)||!await permission(ticket)||provider!==owner||!items.includes(row))return false;
      if(scopeRevision!==owner.scope)throw Object.assign(Error('Import access changed.'),{status:403});
      return true;
    }
    try{
      if(!await allowed())return false;
      const value=await sdk.readClaimWizardReconciliation({proposal:row,signal});
      if(!await allowed())return false;
      reconciliation=Object.freeze({row,value,filter});return true;
    }catch(error){
      if(error?.status===404)throw Object.assign(Error('The linked conversion changed.'),{status:412});
      throw error;
    }finally{if(owned(ticket))reconciling=null;}
  });
 }
 async function verifyProviderRow(ticket,signal,row,owner,pageCursor,write=false){
  const live=()=>active(ticket)&&mode==='claimwizard'&&provider===owner&&items.includes(row);
  async function allowed(){
    if(!live()||!await permission(ticket))return false;
    if(scopeRevision!==owner.scope||write&&!canWrite)throw Object.assign(Error('Import access changed.'),{status:403});
    return live();
  }
  if(!await allowed())return false;
  const [source,page]=await Promise.all([sdk.readClaimWizardStatus({signal}),proposalPage(owner.selection,pageCursor,signal)]);
  if(!await allowed())return false;
  const fresh=page.items.find(item=>item.id===row.id);
  if(!claimWizardProposalPreviewable(fresh,source)||fresh.snapshotGeneration!==row.snapshotGeneration
    ||fresh.checkpointVersion!==row.checkpointVersion||fresh.itemCount!==row.itemCount||fresh.createdAt!==row.createdAt)
    throw Object.assign(Error('The reviewed proposal changed.'),{code:'IMPORT_READ_CHANGED'});
  return fresh;
 }
 function previewProviderProposal(row) {
  if(mode!=='claimwizard' || !contains(row) || providerPreview || typeof sdk.previewClaimWizardProposal!=='function'
    || !claimWizardProposalPreviewable(row,provider.status))return Promise.resolve(false);
  const owner=provider, pageCursor=providerPath.at(-1).cursor;
  const changed=()=>Object.assign(Error('The reviewed proposal changed.'),{code:'IMPORT_READ_CHANGED'});
  previewingProvider=true;
  return run(async(ticket,signal)=>{
    const live=()=>active(ticket) && mode==='claimwizard' && provider===owner && items.includes(row);
    const verify=()=>verifyProviderRow(ticket,signal,row,owner,pageCursor);
    try {
      if(!await verify())return false;
      const value=await sdk.previewClaimWizardProposal({proposal:row,signal});
      if(!live() || !await verify())return false;
      if(value.proposalId!==row.id || value.source!==row.source || value.snapshotGeneration!==row.snapshotGeneration
        || value.checkpointVersion!==row.checkpointVersion || value.itemCount!==row.itemCount)throw changed();
      providerPreview=value;
      return true;
    } catch(error) {
      if(error?.status===404)throw changed();
      throw error;
    } finally {if(owned(ticket))previewingProvider=false;}
  });
 }
 async function verifyConversionPreview(ticket,signal,conversionDetails=true){
  const original=providerPreview,row=items.find(item=>item.id===original?.proposalId);
  if(!original||!row||!provider)return false;
  const owner=provider,pageCursor=providerPath.at(-1).cursor;
  const verify=()=>verifyProviderRow(ticket,signal,row,owner,pageCursor,true);
  const fresh=await verify();if(!fresh)return false;
  const changed=()=>Object.assign(Error('The reviewed proposal changed.'),{status:412});
  const value=await (conversionDetails?sdk.readClaimWizardConversionPreview({proposal:fresh,signal}):sdk.previewClaimWizardProposal({proposal:fresh,signal}));
  if(!active(ticket)||!await verify())return false;
  if(['proposalId','checkpointVersion','snapshotGeneration','mappingVersion','itemCount'].some(k=>value[k]!==original[k])
    ||value.rows.length!==original.rows.length||value.rows.some((r,i)=>r.rowNumber!==original.rows[i].rowNumber||r.status!==original.rows[i].status))throw changed();
  return value;
 }
 function query({more=false,filters=applied[mode],expectedScope=null}={}){
  if(mode==='claimwizard')return providerQuery(more?'next':'first');
  if(!current()||busy||more&&!cursor)return Promise.resolve(false);review=null;const target=mode,f=staffImportFilters(target,filters),after=more?cursor:null;if(!more){clear();applied[target]=f;}phase='loading';
  return run(async(t,signal)=>{if(!await permission(t))return false;
   const requestedScope=scopeRevision;
   if(expectedScope!==null && requestedScope!==expectedScope)throw Object.assign(Error('Import access changed.'),{status:403});
   const raw=await(target==='batches'?sdk.listBatches({...f,...(after?{cursor:after}:{}),signal}):sdk.listRecords({...f,...(after?{cursor:after}:{}),signal}));if(!active(t)||mode!==target)return false;const page=projectImportReadPage(raw,target,f);if(!await permission(t)||mode!==target)return false;
   if(requestedScope!==scopeRevision)throw Object.assign(Error('Import access changed.'),{status:403});
   const known=new Set(items.map(row=>importReadIdentity(target,row)));if(page.items.some(row=>known.has(importReadIdentity(target,row)))||page.nextCursor&&(page.nextCursor===after||seen.has(page.nextCursor)))throw Object.assign(Error('Import pagination changed or repeated an identity.'),{code:'IMPORT_READ_CHANGED'});if(after)seen.add(after);if(target==='records'){recordPageCount++;for(const row of page.items)recordPages.set(row,{cursor:after,count:recordPageCount});}items=[...items,...page.items];cursor=page.nextCursor;phase='ready';preview=null;return true;});
 }
 function recordsForBatch(source,batchId,expectedScope=null){
  mode='records';
  draft.records=staffImportFilters('records',{source,batchId});
  return query({filters:draft.records,expectedScope});
 }
 const contains=row=>current()&&!busy&&authorized&&phase==='ready'&&items.includes(row);
 return Object.freeze({current,absences,conversion,resolution,correction,exceptions,
   prepareGeneration:()=>generationAction(false),confirmGeneration:()=>generationAction(true),
   cancelGeneration(){if(!current()||busy||generation?.phase!=='prepared')return false;generation=null;emit();return true;},
   get state(){if(!current())return{available:false,busy:false,canRead:false,mode,phase:'unavailable',error:'contextChanged',draft:mode==='claimwizard'?null:staffImportFilters(mode),applied:mode==='claimwizard'?null:staffImportFilters(mode),items:[],cursor:null,preview:null,review:null};return{available:true,busy,canRead:authorized,mode,phase,error,draft:draft[mode],applied:applied[mode],items:openingLink&&busy?[]:[...items],cursor,preview,review,generation,mortgageVisible,absences:authorized&&!busy?absences.state:null,absencePage:absences.page,providerStatus:provider?.status??null,providerPage:providerPath.length,providerSelection,providerPreview,previewingProvider,reconciliation:authorized&&!busy?reconciliation:null,reconciling,resolution:resolution.state(),resolutionRow:resolution.rowNumber,correction:correction.state(),correctionRow:correction.rowNumber,loadingCorrectionTarget:correction.loadingTarget,exception:exceptions.state(),exceptionRef:exceptions.reference(),conversion:conversion?.state()};},
  edit(value){if(!current()||busy||mode==='claimwizard')return false;draft[mode]=staffImportFilters(mode,value);return true;},
  load:()=>query(),apply:()=>query({filters:draft[mode]}),more:()=>query({more:true}),
  previousProviderPage:()=>providerQuery('previous'),
  selectProviderWorklist(selection){
    if(!current()||mode!=='claimwizard'||!['all','partial','exceptions','pending_exceptions','corrected_exceptions'].includes(selection)||selection===providerSelection
      ||providerPreview||reconciliation||reconciling||phase==='hidden'||error==='denied')return Promise.resolve(false);
    if(busy){
      if(phase!=='loading')return Promise.resolve(false);
      epoch++;abort?.abort();busy=authorized=false;
    }
    providerSelection=selection;return providerQuery();
  },
  closeCorrectionTarget(){
    if(!current()||!correction.rowNumber)return false;
    if(busy){
      if(!correction.loadingTarget)return false;
      epoch++;abort?.abort();busy=authorized=false;
    }
    return correction.returnToReceipt();
  },
  closeCorrection(){
    if(!current()||!correction.rowNumber||!exceptions.historyPanel)return false;
    if(busy){epoch++;abort?.abort();busy=authorized=false;}
    correction.clear();return exceptions.refreshHistory();
  },
  async closeException(){
    const ref=exceptions.reference();
    if(!current()||mode!=='claimwizard'||!ref)return 'result';
    if(busy){epoch++;abort?.abort();busy=authorized=false;}
    let refreshed=await providerQuery('current');
    if(!refreshed&&current()&&mode==='claimwizard'&&!busy&&error==='changed')refreshed=await providerQuery();
    if(!refreshed||!current()||mode!=='claimwizard')return 'result';
    const proposal=items.find(r=>r.id===ref.proposalId);
    if(!proposal)return 'result';
    if(ref.rowNumber&&claimWizardProposalPreviewable(proposal,provider.status)&&await previewProviderProposal(proposal)
      &&providerPreview?.rows.some(r=>r.rowNumber===ref.rowNumber&&['invalid','conflict'].includes(r.status)))return 'cw-exception-row-'+ref.rowNumber;
    return 'cw-exception-history-'+ref.proposalId;
  },
  readReconciliation(row,filter='all'){
    return contains(row)?loadReconciliation(row,filter):Promise.resolve(false);
  },
  closeResolution(){
    if(!current()||!resolution.rowNumber||!reconciliation)return Promise.resolve(false);
    if(busy){epoch++;abort?.abort();busy=authorized=false;}
    return loadReconciliation(reconciliation.row,reconciliation.filter);
  },
  closeReconciliation(){
    if(!current()||mode!=='claimwizard'||(!reconciling&&!reconciliation))return Promise.resolve(false);
    if(busy){epoch++;abort?.abort();busy=authorized=false;}
    return providerQuery('current');
  },
  previewProviderProposal,
  closeProviderPreview(){
    if(!current() || mode!=='claimwizard' || (!providerPreview && !previewingProvider))return Promise.resolve(false);
    if(busy){epoch++;abort?.abort();busy=authorized=false;}
    return providerQuery('current');
  },
  clearFilters(){if(!current()||busy||mode==='claimwizard')return Promise.resolve(false);draft[mode]=staffImportFilters(mode);return query({filters:draft[mode]});},
  switchMode(next){if(!current()||!['batches','records','claimwizard'].includes(next)||next===mode)return Promise.resolve(false);
    if(busy){if(mode!=='claimwizard')return Promise.resolve(false);epoch++;abort?.abort();busy=authorized=false;}
    mode=next;return query();},
  showBatchRecords(row){if(mode!=='batches'||!contains(row))return Promise.resolve(false);return recordsForBatch(row.source,row.id);},
  showLinkedRecords(row){
    if(mode!=='claimwizard' || !contains(row) || row.source!=='ClaimWizard' || !uuid(row.conversion?.batchId))return Promise.resolve(false);
    return recordsForBatch(row.source,row.conversion.batchId,provider.scope);
  },
  clearBatch(){if(!current()||busy||mode!=='records')return Promise.resolve(false);draft.records=staffImportFilters('records',{...draft.records,batchId:null});return query({filters:draft.records});},
  reviewBatch(row){if(mode!=='batches'||!contains(row))return Promise.resolve(false);const reference=importBatchReviewReference(row);review=preview=null;return run(async(t,signal)=>{if(!await permission(t))return false;const raw=await sdk.reviewBatch({reference,signal});if(!active(t)||mode!=='batches'||!items.includes(row))return false;const value=projectImportBatchReview(raw,reference);if(!await permission(t)||!items.includes(row))return false;review=Object.freeze({row,reference,value,changed:value.version!==reference.version});phase='ready';return true;});},
  refreshReview(){return review?this.reviewBatch(review.row):Promise.resolve(false);},
  closeReview(){if(!current()||busy||!review)return false;review=null;emit();return true;},
  eligibility(row){if(mode!=='batches'||!contains(row)||row.status!=='applied')return Promise.resolve(false);const ref=Object.freeze({batchId:row.id,version:row.version});review=preview=null;return run(async(t,signal)=>{if(!await permission(t))return false;const value=await sdk.reversalPreview({...ref,signal});if(!active(t)||mode!=='batches'||!items.includes(row)||!await permission(t))return false;preview=Object.freeze({reference:ref,value});phase='ready';return true;});},
  async restoreLinkedRecords(ref){
    if(!current() || busy || !Number.isSafeInteger(ref?.pageCount) || ref.pageCount<1)return false;
    mode='records';draft.records=staffImportFilters('records',ref.filters);
    if(!await query({filters:draft.records}))return false;
    while(current() && mode==='records' && recordPageCount<ref.pageCount && cursor && !items.some(row=>matchesLinkedImport(row,ref))){
      if(!await query({more:true}))return false;
    }
    return current() && mode==='records' && items.some(row=>matchesLinkedImport(row,ref));
  },
  openClaim(row,navigate){
    if(mode!=='records'||!contains(row)||row.reversed||!uuid(row.claimId)||typeof navigate!=='function')return Promise.resolve(false);
    const page=recordPages.get(row);if(!page)return Promise.resolve(false);
    const reference=linkedImportReference(row,applied.records,page.cursor,page.count);
    openingLink=true;
    return run(async t=>{
      try {
        if(!await permission(t)||!items.includes(row)||row.reversed)return false;
        const proof=()=>active(t)&&mode==='records'&&items.includes(row)&&!row.reversed;
        await navigate(row.claimId,proof,reference);
        return proof() && permission(t);
      } finally {if(owned(t))openingLink=false;}
    });
  },
  hide(){if(!current())return;epoch++;abort?.abort();busy=authorized=false;clear(true);phase='hidden';error='';emit();},
  dispose(){if(!alive)return;alive=false;epoch++;abort?.abort();busy=authorized=false;clear(true);phase='unavailable';}
 });
}
