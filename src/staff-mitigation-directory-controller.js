import {clientAssetId,closedAssetObject} from './staff-client-asset-sdk.js';
const defaults=()=>Object.freeze({q:'',status:'all'});
function filters(input){
 if(!closedAssetObject(input,['q','status'])||typeof input.q!=='string'||input.q.length>100||!['all','active','suspended','archived'].includes(input.status))throw TypeError('Invalid directory filters.');
 return Object.freeze({q:input.q.trim(),status:input.status});
}
export function createStaffMitigationDirectoryController({client,getContext,isActive=()=>true,onAuthError=()=>{}}={}){
 const origin=getContext?.(),agency=origin?.selectedAgency,agencyId=agency?.agencyId,member=agency?.membershipId,role=agency?.role;
 if(origin?.mode!=='workspace-unavailable'||![agencyId,member].every(clientAssetId)||role!=='agency_admin'||typeof client?.mitigationPartners!=='function'||typeof client.readCapabilitiesSnapshot!=='function')throw TypeError('A verified Admin directory context is required.');
 const sdk=client.mitigationPartners(),listeners=new Set(),seen=new Set();
 let alive=true,generation=0,busy=false,verified=false,loaded=false,items=[],cursor=null,applied=defaults(),error='';
 const notify=()=>{for(const fn of listeners)fn()},clear=()=>{items=[];cursor=null;loaded=false;seen.clear()};
 const belongs=()=>isActive()&&getContext()===origin&&origin.mode==='workspace-unavailable'&&origin.selectedAgency===agency&&agency.agencyId===agencyId&&agency.membershipId===member&&agency.role===role;
 function current(){if(alive&&!belongs()){alive=false;generation++;busy=false;verified=false;clear();applied=defaults();error='contextChanged';notify()}return alive;}
 const valid=t=>current()&&t===generation;
 async function load(more,input){
  if(!current()||busy||more&&(!verified||!loaded||!cursor))return false;
  let next;try{next=more?applied:filters(input)}catch{error='invalidFilters';notify();return false}
  const after=more?cursor:null,t=++generation;let freshAuthority=false;
  busy=true;error='';if(!more){clear();applied=next;verified=false}notify();
  try{
   const caps=await client.readCapabilitiesSnapshot();if(!valid(t))return false;
   if(caps?.role!=='agency_admin'||!Array.isArray(caps.capabilities)||!caps.capabilities.includes('agency.access.manage'))throw Object.assign(Error(),{status:403});
   freshAuthority=true;verified=true;
   if(after&&seen.has(after))throw Object.assign(Error(),{status:409});
   const page=await sdk.list({...next,limit:25,cursor:after});if(!valid(t))return false;
   if(page.nextCursor&&(page.nextCursor===after||seen.has(page.nextCursor)))throw Object.assign(Error(),{status:409});
   const previous=new Map(items.map(row=>[row.id.toLowerCase(),row]));
   if(more&&page.items.some(row=>previous.has(row.id.toLowerCase())&&JSON.stringify(previous.get(row.id.toLowerCase()))!==JSON.stringify(row)))throw Object.assign(Error(),{status:409});
   items=more?[...items,...page.items.filter(row=>!previous.has(row.id.toLowerCase()))]:[...page.items];
   if(after)seen.add(after);cursor=page.nextCursor;loaded=true;return true;
  }catch(e){
   if(!valid(t))return false;
   if([401,403].includes(e.status)){generation++;clear();applied=defaults();verified=false;busy=false;error='denied';notify();if(e.status===401&&current())try{await onAuthError(e)}catch{}return false;}
   if([400,409].includes(e.status)){clear();verified=false;error='changed'}
   else if(more&&freshAuthority)error='pageError';
   else{clear();verified=false;error='readError'}
   return false;
  }finally{if(valid(t)){busy=false;notify()}}
 }
 function deny(e={status:403}){if(!current())return;generation++;clear();applied=defaults();verified=false;busy=false;error='denied';notify();if(e.status===401&&current())void Promise.resolve(onAuthError(e)).catch(()=>{});}
 return Object.freeze({current,deny,get state(){current();return Object.freeze({busy,verified,loaded,items:Object.freeze([...items]),cursor,filters:applied,error})},subscribe(fn){listeners.add(fn);return()=>listeners.delete(fn)},refresh(input=applied){return load(false,input)},more(){return load(true)},dispose(){if(!alive&&listeners.size===0)return;alive=false;generation++;busy=false;verified=false;clear();applied=defaults();listeners.clear()}});
}
