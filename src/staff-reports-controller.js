import {prepareReportFilters} from './staff-reports-sdk.js';
import {clientAssetId} from './staff-client-asset-sdk.js';
export function createStaffReportsController({client,getContext,isActive=()=>true,onAuthError=()=>{}}={}){
 if(!client||typeof client.capabilities!=='function'||typeof client.reports!=='function'||typeof getContext!=='function')throw TypeError('A verified report workspace is required.');
 const origin=getContext(),agency=origin?.selectedAgency?.agencyId,member=origin?.selectedAgency?.membershipId,role=origin?.selectedAgency?.role;
 if(origin?.mode!=='workspace-unavailable'||!clientAssetId(agency)||!clientAssetId(member)||!['agency_admin','adjuster','assistant','accounting'].includes(role))throw TypeError('A current Staff identity is required.');
 let alive=true,generation=0,busy=false,moreBusy=false,verified=false,summary=null,assignees=[],nextCursor=null,error='',moreError='',filters=prepareReportFilters(),sdk=null;const listeners=new Set(),seen=new Set();
 const current=()=>alive&&isActive()&&getContext()===origin&&origin?.mode==='workspace-unavailable'&&origin.selectedAgency?.agencyId===agency&&origin.selectedAgency?.membershipId===member&&origin.selectedAgency?.role===role;
 const valid=token=>current()&&token===generation,emit=()=>{if(current())for(const fn of listeners)fn()},clear=()=>{summary=null;assignees=[];nextCursor=null;verified=false;busy=false;moreBusy=false;seen.clear()};
 function retire(key,token){if(!valid(token))return;generation++;clear();error=key;moreError='';emit()}
 async function deny(e,token){if(!valid(token))return;retire('denied',token);if(e.status===401)try{await onAuthError(e)}catch{}}
 const api={current,get state(){return current()?{busy,moreBusy,verified,summary,assignees:[...assignees],nextCursor,error,moreError,filters}:{busy:false,moreBusy:false,verified:false,summary:null,assignees:[],nextCursor:null,error:'contextChanged',moreError:'',filters:prepareReportFilters()}},subscribe(fn){listeners.add(fn);return()=>listeners.delete(fn)},
  async refresh(input=filters){
   if(!current()||busy||moreBusy)return false;
   let next;
   try{
    next=prepareReportFilters(input);
    if(next.assigneeMembershipId!==null&&next.assigneeMembershipId!==filters.assigneeMembershipId
      &&!assignees.some(v=>v.membershipId===next.assigneeMembershipId))throw TypeError();
   }catch{error='invalidFilters';emit();return false}
   const token=++generation;
   clear();busy=true;error='';moreError='';filters=next;emit();
   try{
    const capabilities=await client.capabilities();
    if(!valid(token))return false;
    if(!Array.isArray(capabilities)||capabilities.some(c=>typeof c!=='string'))throw Error();
    if(!capabilities.includes('claims.read')){await deny({status:403},token);return false}
    sdk=await client.reports();
    if(!valid(token))return false;
    verified=true;
    let readSummary=null,readAssignees=[],readCursor=null;
    const reads=[
     sdk.summary(filters,()=>valid(token)).then(v=>{if(valid(token))readSummary=v}).catch(async e=>{
      if(!valid(token))return;
      if([401,403].includes(e.status))await deny(e,token);
      else if(e.status===409)retire('changed',token);
      else{summary=null;error='readError'}
     }),
     sdk.assignees({},()=>valid(token)).then(v=>{if(valid(token)){readAssignees=[...v.items];readCursor=v.nextCursor}}).catch(async e=>{
      if(!valid(token))return;
      if([401,403].includes(e.status))await deny(e,token);
      else if(e.status===409)retire('changed',token);
      else moreError='readError';
     }),
    ];
    await Promise.all(reads);
    if(!valid(token))return false;

    // Recheck authority after both responses arrive, before exposing private results.
    const currentCapabilities=await client.capabilities();
    if(!valid(token))return false;
    if(!Array.isArray(currentCapabilities)||currentCapabilities.some(c=>typeof c!=='string'))throw Error();
    if(!currentCapabilities.includes('claims.read')){await deny({status:403},token);return false}
    summary=readSummary;
    assignees=readAssignees;
    nextCursor=readCursor;
    return true;
   }catch(e){
    if(!valid(token))return false;
    if([401,403].includes(e.status))await deny(e,token);
    else{clear();error='readError'}
    return false;
   }finally{if(valid(token)){busy=false;emit()}}
  },
  async moreAssignees(){if(!current()||busy||moreBusy||!verified||!nextCursor)return false;const token=generation,cursor=nextCursor;moreBusy=true;moreError='';emit();try{if(seen.has(cursor))throw Object.assign(Error(),{status:409});const page=await sdk.assignees({cursor},()=>valid(token));if(!valid(token))return false;if(page.nextCursor!==null&&(seen.has(page.nextCursor)||page.nextCursor===cursor)||page.items.some(v=>assignees.some(old=>old.membershipId===v.membershipId&&(old.displayLabel!==v.displayLabel||old.role!==v.role))))throw Object.assign(Error(),{status:409});seen.add(cursor);const ids=new Set(assignees.map(v=>v.membershipId));assignees=[...assignees,...page.items.filter(v=>!ids.has(v.membershipId))];nextCursor=page.nextCursor;return true}catch(e){if(!valid(token))return false;if([401,403].includes(e.status))await deny(e,token);else if(e.status===409)retire('changed',token);else moreError='readError';return false}finally{if(valid(token)){moreBusy=false;emit()}}},
  async denyAccess(e){if(current())await deny(e,generation)},
  dispose(){alive=false;generation++;clear();listeners.clear()}
 };return Object.freeze(api);
}
