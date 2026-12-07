import {validateStaffClientView,validateStaffClientViewConfiguration,isStaffClientCustomColumn} from '../packages/ocs-domain/src/staff-client-views.js';
import {createPersonalClientViewJournal,personalClientViewDigest} from './staff-personal-view-journal.js';
const UUID=/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
export function createStaffClientPersonalViewController(host,{storage,externallyBlocked=()=>false,digest=personalClientViewDigest,nonce=()=>globalThis.crypto.randomUUID()}={}){
 const who=host.identity;if(!who||![who.agencyId,who.membershipId].every(v=>typeof v==='string'&&UUID.test(v))||!['agency_admin','adjuster','assistant','accounting'].includes(who.role))return null;
 let alive=true,busy=false,refreshing=false,items=[],selected=null,name='',columns=[...host.configuration().columns],message='',loaded=false,confirm=false,attempt=null,mutation=null,storageFailed=false;
 const listeners=new Set(),disposals=new Set(),current=()=>alive&&who.current()&&host.current(),allowed=()=>current()&&host.allowed();
 const journal=createPersonalClientViewJournal({agencyId:who.agencyId,membershipId:who.membershipId,role:who.role,current,...(storage?{storage}:{})}),pending=()=>journal.read();
 const emit=()=>{if(current())for(const listener of [...listeners])listener()};
 const reset=()=>{selected=null;name='';columns=[...host.configuration().columns];confirm=false};
 const install=row=>{selected=row;name=row.name;columns=[...row.configuration.columns];confirm=false;items=[row,...items.filter(item=>item.id!==row.id)]};
 const withColumns=configuration=>({...configuration,schemaVersion:columns.some(isStaffClientCustomColumn)?2:configuration.schemaVersion,columns:[...columns]});
 const fields=configuration=>validateStaffClientView({name,configuration:withColumns(configuration)});
 const blocked=()=>{const s=pending();return s.error||storageFailed||s.marker};
 const retire=marker=>{try{journal.retire(marker)}catch{storageFailed=true;throw Error('storage')}};
 async function run(action,{refresh=false}={}){
  if(!allowed()||externallyBlocked()||busy)return false;busy=true;refreshing=refresh;message='';confirm=false;const generation=host.generation();emit();
  const valid=()=>allowed()&&generation===host.generation();
  try{if(!valid())return false;await action(host.client,valid);return valid();}
  catch(error){if(!valid())return false;
   if([401,403].includes(error.status)){host.onDenied(error);return false;}
   if(error.message==='storage'){storageFailed=true;message='storage';}
   else if(error.status===412){reset();mutation=null;message='changed';}
   else if(error.status===404){const id=selected?.id;reset();items=items.filter(row=>row.id!==id);mutation=null;message='missing';}
   else message='unconfirmed';return false;
  }finally{busy=false;refreshing=false;emit();}
 }
 async function resolve(client,valid,marker,result){
  if(!valid()||!journal.matches(marker))return;
  if(result.state==='created'){const row=await client.readPersonalClientView(result.viewId);if(!valid()||!journal.matches(marker))return;retire(marker);attempt=null;install(row);message='created';}
  else if(['deleted','cancelled'].includes(result.state)){retire(marker);attempt=null;message='cancelled';}
  else message='unknown';
 }
 const api={get busy(){return busy},current,allowed,
  get state(){if(!allowed())return {items:[],selected:null,name:'',columns:[],busy:false,refreshing:false,message:'',loaded:false,confirm:false,pending:null,storageError:false,canRetry:false,mutationPending:false};const s=pending();return {items:[...items],selected,name,columns:[...columns],busy,refreshing,message,loaded,confirm,pending:s.marker,storageError:Boolean(s.error||storageFailed),canRetry:Boolean(attempt&&s.marker&&journal.matches(attempt.marker)),mutationPending:Boolean(mutation)};},
  subscribe(fn){listeners.add(fn);return()=>listeners.delete(fn)},onDispose(fn){disposals.add(fn);return()=>disposals.delete(fn)},
  draft(next){if(!allowed()||externallyBlocked()||busy||mutation)return;if(Object.hasOwn(next,'name'))name=next.name;if(Array.isArray(next.columns))columns=[...next.columns];confirm=false;if(next.columns)emit();},
  newView(){if(!allowed()||externallyBlocked()||busy||mutation)return;reset();message='';emit();},
  refresh(){return run(async(client,valid)=>{const result=await client.listPersonalClientViews();if(!valid())return;items=[...result.items];loaded=true;if(selected&&!items.some(row=>row.id===selected.id)){reset();mutation=null;message='missing';}},{refresh:true})},
  select(id){if(mutation)return Promise.resolve(false);return run(async(client,valid)=>{const row=await client.readPersonalClientView(id);if(valid())install(row)});},
  create(){
   if(!allowed()||externallyBlocked()||busy||mutation)return Promise.resolve(false);const s=pending();if(s.error||storageFailed||s.marker){message=s.error||storageFailed?'storage':'pending';emit();return Promise.resolve(false);}
   let body,key;try{body=fields(host.configuration());key=nonce();}catch{message='invalid';emit();return Promise.resolve(false);}
   return run(async(client,valid)=>{const hash=await digest(body);if(!valid())return;const marker=journal.retain(key,hash);attempt={body,key,marker};emit();
    const result=await client.readPersonalClientViewCreationIntent(key);if(!valid()||!journal.matches(marker))return;
    if(result.state!=='unknown'){await resolve(client,valid,marker,result);return;}
    const row=await client.createPersonalClientView(body,key);if(valid()&&journal.matches(marker))await resolve(client,valid,marker,{state:'created',viewId:row.id});
   });
  },
  recover(mode='read'){
   if(!['read','fence','retry'].includes(mode))return Promise.resolve(false);const s=pending();if(s.error||storageFailed||!s.marker){message=s.error||storageFailed?'storage':'';emit();return Promise.resolve(false);}const marker=s.marker;
   return run(async(client,valid)=>{if(!journal.matches(marker))return;const result=await(mode==='fence'?client.cancelPersonalClientViewCreationIntent(marker.key):client.readPersonalClientViewCreationIntent(marker.key));if(!valid()||!journal.matches(marker))return;
    if(mode==='retry'&&result.state==='unknown'&&attempt&&attempt.key===marker.key&&journal.matches(attempt.marker)){const row=await client.createPersonalClientView(attempt.body,attempt.key);if(valid()&&journal.matches(marker))await resolve(client,valid,marker,{state:'created',viewId:row.id});}
    else await resolve(client,valid,marker,result);
   });
  },
  update({replaceFilters=false}={}){
   if(!allowed()||externallyBlocked()||busy||!selected||mutation||blocked())return Promise.resolve(false);
   try{mutation={kind:'update',id:selected.id,version:selected.version,body:fields(replaceFilters?host.configuration():selected.configuration),key:nonce()};}catch{message='invalid';emit();return Promise.resolve(false);}return api.retryMutation();
  },
  confirmDelete(){if(!allowed()||externallyBlocked()||busy||!selected||mutation||blocked())return;confirm=true;emit();},keep(){if(busy)return;confirm=false;emit();},
  remove(){if(!allowed()||externallyBlocked()||busy||!selected||!confirm||mutation||blocked())return Promise.resolve(false);try{mutation={kind:'delete',id:selected.id,version:selected.version,key:nonce()};}catch{message='invalid';emit();return Promise.resolve(false);}return api.retryMutation();},
  retryMutation(){if(!mutation)return Promise.resolve(false);const original=mutation;return run(async(client,valid)=>{const result=original.kind==='update'?await client.updatePersonalClientView(original.id,original.version,original.body,original.key):await client.deletePersonalClientView(original.id,original.version,original.key);if(!valid()||mutation!==original)return;
   if(original.kind==='update'){install(result);message='saved';}else{items=items.filter(row=>row.id!==original.id);reset();message='deleted';}mutation=null;
  });},
  reread(){if(!mutation||!allowed()||busy)return Promise.resolve(false);const id=mutation.id;mutation=null;reset();return api.select(id)},
  apply(){if(!allowed()||externallyBlocked()||busy||!selected||mutation||blocked())return Promise.resolve(false);const id=selected.id;return run(async(client,valid)=>{const row=await client.readPersonalClientView(id);if(!valid())return;install(row);message='applied';host.apply(row.configuration)});},
  showColumns(){if(!allowed()||externallyBlocked()||busy)return;try{const c=validateStaffClientViewConfiguration(withColumns(host.configuration()));host.showColumns(c.columns);}catch{message='invalid';emit();}},
  dispose(){alive=false;items=[];reset();columns=[];attempt=null;mutation=null;listeners.clear();for(const cleanup of disposals)cleanup();disposals.clear();}
 };
 return Object.freeze(api);
}
