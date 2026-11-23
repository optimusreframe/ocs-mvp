import {isCustomFieldColumn as isStaffClaimCustomColumn} from '../packages/ocs-domain/src/custom-field-columns.js';
import {captureStaffReadIdentity} from './staff-core-claim-loader.js';
import {validateStaffClaimView,validateStaffClaimViewConfiguration,STAFF_CLAIM_VIEW_COLUMNS} from '../packages/ocs-domain/src/staff-claim-views.js';
import {createPersonalViewJournal,personalViewDigest} from './staff-personal-view-journal.js';

// Private configuration is kept in memory. The journal contains only the
// original nonce and fingerprint, and survives disposal without its payload.
export function createStaffPersonalViewController(context,{storage,externallyBlocked=()=>false,digest=personalViewDigest,nonce=()=>globalThis.crypto.randomUUID()}={}){
 const who=captureStaffReadIdentity(context);if(!who)return null;
 let alive=true,busy=false,items=[],selected=null,name='',columns=[...(context.staffClaimsColumns??STAFF_CLAIM_VIEW_COLUMNS)],message='',loaded=false,confirm=false,attempt=null,mutation=null,storageFailed=false;
 const listeners=new Set(),disposals=new Set();
 const current=()=>alive&&who.current()&&context.staffClaimsView==='list';
 const allowed=()=>current()&&context.staffCapabilitiesVerified&&!context.staffClaimsLoading&&(!context.staffClaimsPageReadIdentity||context.staffClaimsPageReadIdentity.current());
 const journal=createPersonalViewJournal({agencyId:who.agencyId,membershipId:who.actorId,role:who.role,current,...(storage?{storage}:{})});
 const pending=()=>journal.read();
 const emit=()=>{if(current())for(const listener of listeners)listener()};
 const install=row=>{selected=row;name=row.name;columns=[...row.configuration.columns];confirm=false;items=[row,...items.filter(item=>item.id!==row.id)];};
 const fields=(configuration)=>validateStaffClaimView({name,configuration:{...configuration,schemaVersion:columns.some(isStaffClaimCustomColumn)?2:1,columns:[...columns]}});
 const portfolio=()=>({schemaVersion:columns.some(isStaffClaimCustomColumn)?2:1,q:context.staffClaimsQuery,status:context.staffClaimsStatus,sort:context.staffClaimsSort,clientId:context.staffClaimsClientFilter??null,columns:[...columns]});
 const retire=marker=>{try{journal.retire(marker)}catch{storageFailed=true;throw Error('storage')}};
 async function run(action){
  if(!allowed()||externallyBlocked()||busy)return false;
  busy=true;message='';confirm=false;emit();const generation=context.staffClaimsGeneration;
  const valid=()=>allowed()&&context.staffClaimsGeneration===generation;
  try{const client=await context.staffClaimsClientForSession();if(!valid())return false;await action(client,valid);return valid();}
  catch(error){if(!valid())return false;
   if([401,403].includes(error.status)){context.clearStaffClaimsWorkspace();context.staffClaimsView='list';context.staffClaimsError='No se pudo autorizar la cartera. Verifica la sesión y vuelve a intentar.';context.renderStaffAuthGate();if(error.status===401)try{await context.staffAuthSession.inspect()}catch{}return false;}
   if(error.message==='storage'){storageFailed=true;message='storage';}
   else if(error.status===412){selected=null;mutation=null;message='changed';}
   else if(error.status===404){selected=null;message='missing';}
   else message='unconfirmed';return false;
  }finally{busy=false;emit();}
 }
 async function resolve(client,valid,marker,result){
  if(!valid()||!journal.matches(marker))return;
  if(result.state==='created'){
   const row=await client.readPersonalClaimView(result.viewId);if(!valid()||!journal.matches(marker))return;
   retire(marker);attempt=null;install(row);message='created';
  }else if(['deleted','cancelled'].includes(result.state)){
   retire(marker);attempt=null;message='cancelled';
  }else message='unknown';
 }
 const api={get busy(){return busy},
  current,allowed,
  get state(){if(!current())return {items:[],selected:null,name:'',columns:[],busy:false,message:'',loaded:false,confirm:false,pending:null,storageError:false,canRetry:false,mutationPending:false};const status=pending();return {items:[...items],selected,name,columns:[...columns],busy,message,loaded,confirm,pending:status.marker,storageError:Boolean(status.error||storageFailed),canRetry:Boolean(attempt&&status.marker&&journal.matches(attempt.marker)),mutationPending:Boolean(mutation)};},
  subscribe(listener){listeners.add(listener);return()=>listeners.delete(listener)},
  onDispose(listener){disposals.add(listener);return()=>disposals.delete(listener)},
  draft(next){if(!allowed()||externallyBlocked()||busy||mutation)return;if(Object.hasOwn(next,'name'))name=next.name;if(next.columns)columns=[...next.columns];confirm=false;if(next.columns)emit();},
  newView(){if(!allowed()||externallyBlocked()||busy||mutation)return;selected=null;name='';columns=[...(context.staffClaimsColumns??STAFF_CLAIM_VIEW_COLUMNS)];confirm=false;message='';emit();},
  refresh(){return run(async(client,valid)=>{const result=await client.listPersonalClaimViews();if(!valid())return;items=[...result.items];loaded=true;message='';if(selected&&!items.some(row=>row.id===selected.id)){selected=null;mutation=null;message='missing';}})},
  select(id){if(mutation)return Promise.resolve(false);return run(async(client,valid)=>{const row=await client.readPersonalClaimView(id);if(valid())install(row);});},
  create(){
   if(!allowed()||externallyBlocked()||busy||mutation)return Promise.resolve(false);const status=pending();if(status.error||storageFailed||status.marker){message=status.error||storageFailed?'storage':'pending';emit();return Promise.resolve(false);}
   let body,key;try{body=fields(portfolio());key=nonce();}catch{message='invalid';emit();return Promise.resolve(false);}
   return run(async(client,valid)=>{const hash=await digest(body);if(!valid())return;
    let marker;try{marker=journal.retain(key,hash)}catch{throw Error('storage')}attempt={body,key,marker};emit();
    const result=await client.readPersonalClaimViewCreationIntent(key);if(!valid()||!journal.matches(marker))return;
    if(result.state!=='unknown'){await resolve(client,valid,marker,result);return;}
    const row=await client.createPersonalClaimView(body,key);if(!valid()||!journal.matches(marker))return;
    // Resolve through a fresh authorized read even when the POST replied.
    await resolve(client,valid,marker,{state:'created',viewId:row.id});
   });
  },
  recover(mode='read'){
   const status=pending();if(status.error||storageFailed||!status.marker){message=status.error||storageFailed?'storage':'';emit();return Promise.resolve(false);}
   const marker=status.marker;
   return run(async(client,valid)=>{
    if(!journal.matches(marker))return;
    const result=await (mode==='fence'?client.cancelPersonalClaimViewCreationIntent(marker.key):client.readPersonalClaimViewCreationIntent(marker.key));
    if(!valid()||!journal.matches(marker))return;
    if(mode==='retry'&&result.state==='unknown'&&attempt&&attempt.key===marker.key&&journal.matches(attempt.marker)){
     const row=await client.createPersonalClaimView(attempt.body,attempt.key);if(!valid()||!journal.matches(marker))return;await resolve(client,valid,marker,{state:'created',viewId:row.id});
    }else await resolve(client,valid,marker,result);
   });
  },
  update({replaceFilters=false}={}){
   if(!selected||mutation||pending().marker)return Promise.resolve(false);let body;try{body=fields(replaceFilters?portfolio():selected.configuration)}catch{message='invalid';emit();return Promise.resolve(false);}
   if(!allowed()||externallyBlocked()||busy)return Promise.resolve(false);mutation={kind:'update',id:selected.id,version:selected.version,body,key:nonce()};return api.retryMutation();
  },
  confirmDelete(){if(!allowed()||externallyBlocked()||busy||!selected||mutation||pending().marker)return;confirm=true;emit();},
  keep(){if(busy)return;confirm=false;emit();},
  remove(){if(!allowed()||externallyBlocked()||busy||!selected||!confirm||mutation||pending().marker)return Promise.resolve(false);mutation={kind:'delete',id:selected.id,version:selected.version,key:nonce()};return api.retryMutation();},
  retryMutation(){if(!mutation)return Promise.resolve(false);const original=mutation;return run(async(client,valid)=>{
   const result=original.kind==='update'?await client.updatePersonalClaimView(original.id,original.version,original.body,original.key):await client.deletePersonalClaimView(original.id,original.version,original.key);
   if(!valid()||mutation!==original)return;if(original.kind==='update')install(result);else{items=items.filter(item=>item.id!==original.id);selected=null;name='';message='deleted';}mutation=null;if(original.kind==='update')message='saved';
  });},
  reread(){if(!mutation||!allowed()||busy)return Promise.resolve(false);const id=mutation.id;mutation=null;selected=null;return api.select(id);},
  apply(){if(!selected||mutation||pending().marker)return Promise.resolve(false);const id=selected.id;return run(async(client,valid)=>{const row=await client.readPersonalClaimView(id);if(!valid())return;install(row);const c=row.configuration;context.staffClaimsQuery=c.q;context.staffClaimsStatus=c.status;context.staffClaimsSort=c.sort;context.staffClaimsClientFilter=c.clientId;context.staffClaimsColumns=[...c.columns];context.staffClaimsCursors=[null];message='applied';void context.loadStaffClaimsPage(null);});},
  showColumns(){if(!allowed()||externallyBlocked()||busy||!columns.length)return;try{validateStaffClaimViewConfiguration(portfolio())}catch{message='invalid';emit();return;}const before=(context.staffClaimsColumns??[]).filter(isStaffClaimCustomColumn),after=columns.filter(isStaffClaimCustomColumn);context.staffClaimsColumns=[...columns];if(JSON.stringify(before)!==JSON.stringify(after)){context.staffClaimsCursors=[null];void context.loadStaffClaimsPage(null)}else context.renderStaffAuthGate();},
  clearClient(){if(!allowed()||externallyBlocked()||busy)return;context.staffClaimsClientFilter=null;context.staffClaimsCursors=[null];void context.loadStaffClaimsPage(null);},
  dispose(){alive=false;items=[];selected=null;name='';columns=[];attempt=null;mutation=null;listeners.clear();for(const cleanup of disposals)cleanup();disposals.clear();}
 };
 return Object.freeze(api);
}
