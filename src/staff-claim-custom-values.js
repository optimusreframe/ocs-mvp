import {readStaffPortfolioPage} from './staff-portfolio-query.js';
import {createRecordCustomValuesController} from './staff-record-custom-values-controller.js';
import {renderRecordCustomValues,beginRecordCustomValuesRender} from './staff-record-custom-values-view.js';
import {captureStaffReadIdentity,hasPendingStaffClaimWork} from './staff-core-claim-loader.js';
import {disposeStaffClaimCustomValues} from './staff-claim-custom-values-state.js';
import {redactStaffClaimScopeAfterDeniedRead} from './staff-claim-edit.js';
import {recordCustomValuesText} from './staff-record-custom-values-i18n.js';
async function refreshStaffClaimCustomValues(context,{scope,who,claimId,clientId,receipt}){
  if(scope!==context.staffClaimDetailReadIdentity||!scope.current()||!who.current()||!context.staffCapabilitiesVerified||!context.staffCanReadWorkflow||context.staffClaimsView!=='detail')return;
  delete scope.customValuesRefresh;
  const filters={cursor:null,q:context.staffClaimsQuery,status:context.staffClaimsStatus,sort:context.staffClaimsSort,...(context.staffClaimsClientFilter?{clientId:context.staffClaimsClientFilter}:{})};
  disposeStaffClaimCustomValues(context);context.staffClaimsPage={items:[],nextCursor:null,error:'El expediente cambió; actualiza la cartera.'};context.staffClaimsCursors=[null];
  if(receipt)context.invalidateLocalClaimLinkedReadModels({agencyId:who.agencyId,clientId,claimId,kind:'customFields'});
  let fresh;
  const belongs=()=>who.current()&&fresh!==scope&&fresh===context.staffClaimDetailReadIdentity&&fresh?.current();
  try{
   const reading=context.loadStaffClaimDetail(claimId,clientId);fresh=context.staffClaimDetailReadIdentity;
   if(belongs())fresh.customValuesRefresh={pending:true};
   await reading;if(!belongs()||!context.staffClaimsDetail||context.staffClaimsError)return;
   if(receipt&&context.staffClaimsDetail.version<receipt.version)throw Error('stale');
   const client=await context.staffClaimsClientForSession();if(!belongs())return;
   const page=await readStaffPortfolioPage(context,client,filters);if(!belongs())return;
   if(filters.q!==context.staffClaimsQuery||filters.status!==context.staffClaimsStatus||filters.sort!==context.staffClaimsSort||(filters.clientId??null)!==(context.staffClaimsClientFilter??null))throw Error('stale');
   const record=context.staffClaimsDetail;
   if(!Array.isArray(page.items)||page.items.some(row=>row.id===claimId&&!['lossType','lossDate','region','stage','status'].every(key=>row[key]===record[key])))throw Error('stale');
   context.staffClaimsPage=page;delete fresh.customValuesRefresh;if(receipt)fresh.customValuesNotice='saved';
  }catch(error){
   if(!belongs())return;
   if([401,403,404].includes(error.status)){await redactStaffClaimScopeAfterDeniedRead(context,error,fresh);return;}
   disposeStaffClaimCustomValues(context);fresh.customValuesRefresh={pending:false,failed:true,confirmed:Boolean(receipt),confirmedVersion:receipt?.version??null};
  }finally{if(belongs()){if(fresh.customValuesRefresh?.pending)fresh.customValuesRefresh={pending:false,failed:true,confirmed:Boolean(receipt),confirmedVersion:receipt?.version??null};context.renderStaffAuthGate()}}
 }
export function ensureStaffClaimCustomValues(context){
 const scope=context.staffClaimDetailReadIdentity,detail=context.staffClaimsDetail,who=captureStaffReadIdentity(context);
 if(scope?.customValues&&!scope.customValues.controller.current())disposeStaffClaimCustomValues(context);
 if(scope?.customValuesRefresh)return null;
 if(!scope||!scope.current()||!who||!who.current()||!context.staffCapabilitiesVerified||!context.staffCanReadWorkflow||context.staffClaimsView!=='detail'||context.staffClaimsLoading||context.staffClaimsError||!detail||!Number.isSafeInteger(detail.version)||detail.version<1)return null;
 if(scope.customValues)return scope.customValues.controller;
 const version=detail.version,clientId=detail.clientId,claimId=detail.id;
 let controller;
 const current=()=>who.current()&&scope.current()&&context.staffClaimDetailReadIdentity===scope&&scope.customValues?.controller===controller&&context.staffClaimsView==='detail'&&!context.staffClaimsLoading&&!context.staffClaimsError&&context.staffCapabilitiesVerified&&context.staffCanReadWorkflow&&context.staffClaimsDetail===detail&&detail.id===claimId&&detail.clientId===clientId&&detail.version===version;
 const canWrite=()=>current()&&context.staffClaimsCanWrite&&detail.status==='open'&&!hasPendingStaffClaimWork(context,{ignoreCustomValues:true})&&!context.staffCalendarSaving&&!context.staffCalendarPendingMutation&&!context.staffClaimDocumentPanel?.blocked;
 const lease=async(method,args)=>{if(!current())throw Error('stale');const client=await context.staffClaimsClientForSession();if(!current())throw Error('stale');const result=await client[method](...args);if(!current())throw Error('stale');return result};

 controller=createRecordCustomValuesController({entityType:'claim',entityId:claimId,version,current,canWrite,
  client:{readCustomFieldValues:(...args)=>lease('readCustomFieldValues',args),updateCustomFieldValues:(...args)=>lease('updateCustomFieldValues',args)},
  onStateChange:()=>{if(current())context.renderStaffAuthGate()},
  onDenied:error=>{if(!current())return;disposeStaffClaimCustomValues(context);void redactStaffClaimScopeAfterDeniedRead(context,error,scope)},
  onChanged:receipt=>{void refreshStaffClaimCustomValues(context,{scope,who,claimId,clientId,receipt})},onReload:()=>{void refreshStaffClaimCustomValues(context,{scope,who,claimId,clientId,receipt:null})}
 });scope.customValues={controller};queueMicrotask(()=>{if(current())void controller.load()});return controller;
}
export function beginStaffClaimCustomValuesRender(context){
 const old=context.staffClaimDetailReadIdentity?.customValues?.controller;
 if(old&&!old.current())disposeStaffClaimCustomValues(context);
 return beginRecordCustomValuesRender(context.staffClaimDetailReadIdentity?.customValues?.controller);
}
export function renderStaffClaimCustomValues(context,document=globalThis.document){
 const scope=context.staffClaimDetailReadIdentity;
 if(scope?.current()&&context.staffCapabilitiesVerified&&scope.customValuesRefresh){const root=document.createElement('section');root.className='staff-record-custom-fields';const copy=(tag,key)=>{const n=document.createElement(tag);n.setAttribute('data-record-custom-copy',key);n.setAttribute('data-record-custom-entity','claim');n.setAttribute('data-portal-translate','off');n.textContent=recordCustomValuesText(key,document.documentElement?.lang,'claim');return n};const note=copy('p',scope.customValuesRefresh.pending?'refreshing':scope.customValuesRefresh.confirmed?'refreshRequired':'readError');note.setAttribute('role','status');root.append(note);if(!scope.customValuesRefresh.pending){const read=copy('button','reload');read.type='button';read.className='btn';read.addEventListener('click',()=>{if(scope===context.staffClaimDetailReadIdentity&&scope.current()&&scope.customValuesRefresh?.failed){void refreshStaffClaimCustomValues(context,{scope,who:captureStaffReadIdentity(context),claimId:scope.claimId,clientId:scope.clientId,receipt:scope.customValuesRefresh.confirmedVersion?{version:scope.customValuesRefresh.confirmedVersion}:null})}});root.append(read)}return root;}
 const controller=ensureStaffClaimCustomValues(context);if(!controller)return null;const root=renderRecordCustomValues(controller,document);if(context.staffClaimDetailReadIdentity.customValuesNotice){const note=document.createElement('p');note.setAttribute('role','status');note.setAttribute('data-record-custom-copy','saved');note.setAttribute('data-record-custom-entity','claim');note.setAttribute('data-portal-translate','off');note.textContent=recordCustomValuesText('saved',document.documentElement?.lang,'claim');root.append(note)}return root;}
