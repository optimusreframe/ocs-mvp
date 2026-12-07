import{canAccessCustomerTab}from'./customer-tab-permissions.js';
export const staffClientRelationStatuses=kind=>kind==='profile'?['active','archived','deleted']:kind==='claims'?['all','open','closed']:kind==='tasks'?['all','open','in_progress','blocked','done','cancelled']:kind==='documents'?['all','metadata_only','quarantined','available_internal','archived']:kind==='activity'?[]:['active','archived'];
export const staffClientRelationTabs=Object.freeze(['profile','claims','tasks','documents','properties','policies','mortgages','activity','notes']);
const uuid=/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
export async function readStaffClientRelationPage(client,clientId,kind,cursor,filter,capabilities){
  if(kind==='profile')return capabilities.includes('claims.write')?client.readPolicyholders(clientId,{cursor,limit:25,status:filter}):Object.freeze({items:Object.freeze([]),nextCursor:null});
  if(kind==='claims')return client.list({clientId,cursor,sort:'updated_desc',status:filter==='all'?'':filter});
  if(kind==='tasks')return client.readTasks({clientId},{cursor,limit:25,status:filter==='all'?'':filter});
  if(kind==='documents')return client.readDocuments({clientId,cursor,limit:25,status:filter==='all'?'':filter});
  if(kind==='properties')return client.readProperties(clientId,cursor,{limit:25,status:filter});
  if(kind==='policies')return client.readPolicies(clientId,cursor,{limit:25,status:filter});
  if(kind==='mortgages')return client.readClientMortgages(clientId,{cursor,status:filter});
  if(kind==='notes')return client.readClientNotes(clientId,{cursor,status:filter});
  return client.readClientActivity(clientId,{cursor});
 }

export function createStaffClientRelationsController({client,clientId,getContext,current:owner=()=>true,blocked=()=>false,onProfile=()=>{},onDenied=()=>{}}={}){
 if(!uuid.test(clientId||'')||typeof getContext!=='function')throw new TypeError('A fixed client relation scope is required.');
 const auth=getContext(),agencyId=auth?.selectedAgency?.agencyId,member=auth?.selectedAgency?.membershipId,role=auth?.selectedAgency?.role;let alive=true,generation=0,tab='profile',page=null,profile=null,capabilities=[],accessPolicy=null,authority=null,verified=false,busy=false,error='';const listeners=new Set(),filters=Object.fromEntries(staffClientRelationTabs.map(k=>[k,staffClientRelationStatuses(k)[0]??'']));
 const current=()=>alive&&owner()&&getContext()===auth&&auth?.mode==='workspace-unavailable'&&auth.selectedAgency?.agencyId===agencyId&&auth.selectedAgency?.membershipId===member&&auth.selectedAgency?.role===role;
 const emit=()=>{if(current())for(const fn of listeners)fn()},allowed=kind=>verified&&canAccessCustomerTab(kind,k=>capabilities.includes(k),accessPolicy);
 const own=token=>current()&&generation===token&&!blocked();
 async function deny(e,parent){if(!current())return;page=null;error=e.status===401?'session':'denied';if(parent||e.status===401){verified=false;profile=null;capabilities=[];accessPolicy=null;await onDenied(e)}emit()}
 const api={current,blocked:()=>blocked(),
  get state(){if(!current())return{tab:'profile',page:null,profile:null,capabilities:[],allowed:[],verified:false,busy:false,error:'contextChanged'};return{tab,filter:filters[tab],page,profile,capabilities:[...capabilities],allowed:staffClientRelationTabs.filter(allowed),verified,busy,error}},
  subscribe(fn){listeners.add(fn);return()=>listeners.delete(fn)},
  async refresh(kind=tab,{append=false,status:nextStatus}={}){
   if(!current()||blocked()||busy||!staffClientRelationTabs.includes(kind)||append&&(kind!==tab||!page?.nextCursor))return false;
   if(nextStatus!==undefined&&!staffClientRelationStatuses(kind).includes(nextStatus))return false;const filterChanged=nextStatus!==undefined&&nextStatus!==filters[kind];if(append&&filterChanged)return false;if(nextStatus!==undefined)filters[kind]=nextStatus;
   const token=++generation,prior=kind===tab&&!filterChanged?page:null,priorVersion=profile?.version,priorAuthority=authority,cursor=append?prior.nextCursor:null;tab=kind;busy=true;page=null;error='';emit();let stage='permission',freshAuthority=null,freshProfile=null;
   try{
    const snapshot=await client.readCapabilitiesSnapshot();if(!own(token))return false;
    if(snapshot.role!==role)throw Object.assign(Error(),{status:401});if(!snapshot.capabilities.includes('clients.read'))throw Object.assign(Error(),{status:403});
    capabilities=[...snapshot.capabilities];accessPolicy=snapshot.accessPolicy;verified=true;freshAuthority=JSON.stringify([snapshot.role,[...snapshot.capabilities].sort(),snapshot.accessPolicy]);
    stage='parent';freshProfile=await client.readClient(clientId);if(!own(token))return false;if(freshProfile.id!==clientId)throw Object.assign(Error(),{status:404});profile=freshProfile;authority=freshAuthority;onProfile(freshProfile,snapshot);if(!own(token))return false;
    if(kind==='profile'&&filters.profile==='deleted'&&!['clients.read','clients.write','claims.write'].every(k=>capabilities.includes(k))){filters.profile='active';error='unavailable';return false}
    if(!allowed(kind)){error='unavailable';return false}if(append&&(priorAuthority!==freshAuthority||priorVersion!==freshProfile.version))throw Object.assign(Error(),{status:409});
    stage='read';const next=await readStaffClientRelationPage(client,clientId,kind,cursor,filters[kind],capabilities);if(!own(token))return false;
    if(next.items.some(row=>['profile','claims','properties','policies','documents','tasks'].includes(kind)&&row.clientId!==clientId||kind==='tasks'&&row.claimId!==null)||new Set(next.items.map(r=>r.id)).size!==next.items.length)throw Object.assign(Error(),{status:409});
    if(append&&(next.nextCursor===cursor||next.items.some(r=>prior.items.some(old=>old.id===r.id))))throw Object.assign(Error(),{status:409});
    page=Object.freeze({...next,items:Object.freeze(append?[...prior.items,...next.items]:[...next.items])});return true;
   }catch(e){if(!own(token))return false;if([401,403,404].includes(e.status)){await deny(e,stage!=='read');return false}error=[409,412].includes(e.status)?'changed':'readError';if(stage==='permission'){verified=false;capabilities=[];accessPolicy=null;profile=null}else if(stage==='read'&&error==='readError'&&priorAuthority===freshAuthority&&priorVersion===freshProfile?.version)page=prior;return false}
   finally{if(current()&&generation===token){busy=false;if(blocked()){page=null;error='changed'}emit()}}
  },
  more(){return api.refresh(tab,{append:true})},
  async openSource(row,kind,onOpen){if(!current()||blocked()||busy||!page?.items.includes(row)||typeof onOpen!=='function')return false;const token=generation,sourceTab=tab;let stage='permission';busy=true;emit();try{
   const snapshot=await client.readCapabilitiesSnapshot();if(!own(token)||tab!==sourceTab||!page?.items.includes(row))return false;
   if(snapshot.role!==role)throw Object.assign(Error(),{status:401});if(!snapshot.capabilities.includes('clients.read'))throw Object.assign(Error(),{status:403});
   capabilities=[...snapshot.capabilities];accessPolicy=snapshot.accessPolicy;if(!allowed(sourceTab)){page=null;error='unavailable';return false}
   stage='parent';const parent=await client.readClient(clientId);if(!own(token))return false;if(parent.id!==clientId)throw Object.assign(Error(),{status:404});stage='source';
   const proof=()=>own(token)&&tab===sourceTab&&page?.items.includes(row);return Boolean(await onOpen(Object.freeze({clientId,row,kind}),proof));
  }catch(e){if(own(token)){if([401,403,404].includes(e.status))await deny(e,stage!=='source');else error='readError'}return false}finally{if(current()&&generation===token){busy=false;emit()}}},
  denyWrite(e,parent=true){return deny(e,parent)},
  dispose(){alive=false;generation++;page=profile=null;capabilities=[];accessPolicy=null;listeners.clear()}
 };return Object.freeze(api);
}
