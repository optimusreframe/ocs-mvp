import{assertStaffDocumentReadCapability}from'./read-access-denied.js';
import{clientAssetId}from'./staff-client-asset-sdk.js';
const fail=status=>Object.assign(Error('Draft read access could not be verified.'),{status});
export function createStaffManualDraftReader({client,clientId,documentId,getContext,current:owner=()=>true,blocked=()=>false,onChange=()=>{},onDenied=async()=>{}}={}){
 if(![clientId,documentId].every(clientAssetId)||typeof getContext!=='function')throw TypeError('A fixed manual draft read scope is required.');
 const auth=getContext(),{agencyId,membershipId,role}=auth?.selectedAgency??{};let alive=true,epoch=0,open=false,busy=false,verified=false,items=[],nextCursor=null,error='',authority=null,seen=[];
 const current=()=>alive&&owner()&&getContext()===auth&&auth?.mode==='workspace-unavailable'&&auth.selectedAgency?.agencyId===agencyId&&auth.selectedAgency?.membershipId===membershipId&&auth.selectedAgency?.role===role;
 const emit=()=>{if(current())onChange()},clear=()=>{verified=false;items=[];nextCursor=null;authority=null;seen=[]};
 const api={current,get state(){return current()?{open,busy,verified,items:structuredClone(items),nextCursor,error,epoch}:{open:false,busy:false,verified:false,items:[],nextCursor:null,error:'',epoch}},
 close(){if(!current())return false;epoch++;open=false;busy=false;error='';clear();emit();return true},
 async refresh({append=false}={}){
  if(!current()||blocked()||busy||append&&(!open||!verified||!nextCursor))return false;
  const prior={verified,items,nextCursor,authority,seen},cursor=append?nextCursor:null,token=++epoch;open=true;busy=true;error='';clear();emit();let signature=null,stage='permission';const own=()=>current()&&epoch===token&&!blocked();
  try{const caps=await client.readCapabilitiesSnapshot();if(!own())return false;if(caps.role!==role)throw fail(401);if(!caps.capabilities.includes('clients.read'))throw Object.assign(fail(403),{clientParentDenied:true});assertStaffDocumentReadCapability(caps);
   signature=JSON.stringify([caps.role,[...caps.capabilities].sort(),caps.accessPolicy]);if(append&&signature!==prior.authority)throw fail(409);stage='read';
   const page=await client.readPolicyExtractionDrafts(clientId,documentId,{cursor,limit:25});if(!own())return false;
   if(!page||!Array.isArray(page.items)||page.items.some(row=>row.clientId!==clientId||row.documentId!==documentId)||new Set(page.items.map(row=>row.id)).size!==page.items.length||page.nextCursor!==null&&(typeof page.nextCursor!=='string'||!page.nextCursor.length))throw fail(409);
   if(append&&(page.nextCursor&&(page.nextCursor===cursor||prior.seen.includes(page.nextCursor))||page.items.some(row=>prior.items.some(old=>old.id===row.id))))throw fail(409);
   // An authoritative empty page retires all prior private projections, including a previous page.
   items=structuredClone(append&&page.items.length?[...prior.items,...page.items]:page.items);nextCursor=page.nextCursor;authority=signature;seen=append?[...prior.seen,cursor]:[];verified=true;return true;
  }catch(e){if(!own())return false;clear();error=e.status===401?'session':[403,404].includes(e.status)?'denied':[409,412].includes(e.status)?'changed':'readError';
   if([401,403,404].includes(e.status)){epoch++;await onDenied(e);return false}
   if(stage==='read'&&error==='readError'&&e.status>=500&&e.status<=599&&prior.verified&&signature===prior.authority){items=prior.items;nextCursor=prior.nextCursor;authority=prior.authority;seen=prior.seen;verified=true}return false;
  }finally{if(current()&&(epoch===token||epoch===token+1&&['session','denied'].includes(error))){busy=false;if(blocked()){clear();error='changed'}emit()}}
 },
 more(){return api.refresh({append:true})},dispose(){alive=false;epoch++;open=false;busy=false;clear()}
 };return Object.freeze(api);
}
