const defaults=()=>({reason:'all',priority:'all',sort:'due_asc',assigneeMembershipId:null});
export function createStaffHomeController({client,getContext,onNavigate,restoreFilters,onAuthError=()=>{},onOpenClaim=()=>{},onOpenTask=()=>{},onOpenDocument=()=>{},onOpenCalendarEvent=()=>{},onOpenNote=()=>{},onOpenPortalRequest=()=>{}}={}){
 if(!client||typeof client.capabilities!=='function'||typeof client.home!=='function'||typeof getContext!=='function')throw new TypeError('A verified Home workspace is required.');
 const origin=getContext(),who=origin?.selectedAgency,agency=who?.agencyId,member=who?.membershipId,role=who?.role;
 let alive=true,generation=0,summaryGeneration=0,summary=null,page=null,capabilities=[],verified=false,busy=false,summaryLoading=false,priorityLoading=false,assigneeLoading=false,assigneeError='',summaryError='',priorityError='',navigationError='',filters=defaults(),sdk=null;
 const listeners=new Set(),current=()=>alive&&getContext()===origin&&origin?.mode==='workspace-unavailable'&&origin.selectedAgency?.agencyId===agency&&origin.selectedAgency?.membershipId===member&&origin.selectedAgency?.role===role;
 const emit=()=>{if(current())for(const fn of listeners)fn()},has=cap=>verified&&capabilities.includes(cap),valid=token=>current()&&token===generation;
 const clear=()=>{summaryGeneration++;summary=null;page=null;capabilities=[];verified=false;busy=false;summaryLoading=false;priorityLoading=false;assigneeLoading=false;assigneeError='';summaryError='';priorityError='';navigationError=''};
 async function unauthorized(error){generation++;clear();summaryError=priorityError='denied';emit();try{await onAuthError(error)}catch{}}
 async function summaryRead(token){const read=++summaryGeneration,summaryCurrent=()=>valid(token)&&read===summaryGeneration;summaryLoading=true;summaryError='';emit();try{const result=await sdk.readSummary();if(summaryCurrent())summary=result}catch(error){if(!summaryCurrent())return;if(error.status===401){await unauthorized(error);return}summary=null;summaryError=error.status===403?'denied':'readError';if(error.status===403)capabilities=capabilities.filter(c=>c!=='claims.read')}finally{if(summaryCurrent()){summaryLoading=false;emit()}}}
 async function priorityRead(token,cursor=null,parent=null){
  const query={...filters,cursor,limit:25};priorityLoading=true;priorityError='';assigneeError='';if(!cursor)page=null;emit();
  try{const result=await sdk.listPriorities(query);if(!valid(token)||cursor&&page!==parent)return;const rows=cursor?[...parent.items.filter(old=>!result.items.some(row=>row.id===old.id)),...result.items]:[...result.items];if(cursor&&result.nextCursor===cursor)throw Object.assign(Error(),{status:409});page=Object.freeze({...result,items:Object.freeze(rows)})}
  catch(error){if(!valid(token))return;if(error.status===401){await unauthorized(error);return}if(error.status===403){page=null;summary=null;summaryGeneration++;summaryLoading=false;summaryError='changed';capabilities=capabilities.filter(c=>c!=='tasks.read');priorityError='denied'}else if(error.status===409){page=null;priorityError='changed'}else priorityError='readError';}
  finally{if(valid(token)){priorityLoading=false;emit()}}
 }
 const api={current,
  invalidate(){if(!current())return;generation++;clear();summaryError=priorityError='changed';emit()},
  get state(){if(!current())return{summary:null,page:null,capabilities:[],verified:false,busy:false,summaryLoading:false,priorityLoading:false,assigneeLoading:false,assigneeError:'',summaryError:'contextChanged',priorityError:'',navigationError:'',filters:defaults()};return{summary,page,capabilities:[...capabilities],verified,busy,summaryLoading,priorityLoading,assigneeLoading,assigneeError,summaryError,priorityError,navigationError,filters:{...filters}}},
  subscribe(fn){listeners.add(fn);return()=>listeners.delete(fn)},
  async refresh(){if(!current())return false;const token=++generation;clear();busy=true;emit();try{const next=await client.capabilities();if(!valid(token))return false;if(!Array.isArray(next)||next.some(c=>typeof c!=='string'))throw Error();capabilities=[...next];if(restoreFilters){filters=restoreFilters()??defaults();restoreFilters=null;}verified=true;sdk=await client.home();if(!valid(token))return false;const reads=[];if(has('claims.read'))reads.push(summaryRead(token));else summaryError='denied';if(has('tasks.read'))reads.push(priorityRead(token));else priorityError='denied';emit();await Promise.all(reads);return valid(token)}catch(error){if(!valid(token))return false;if(error.status===401){await unauthorized(error);return false}clear();summaryError=priorityError=error.status===403?'denied':'readError';return false}finally{if(valid(token)){busy=false;emit()}}},
  applyFilters(next){if(!current()||busy||priorityLoading||assigneeLoading||!has('tasks.read'))return Promise.resolve(false);const keys=['reason','priority','sort','assigneeMembershipId'];if(!next||Object.keys(next).some(k=>!keys.includes(k))||!['all','overdue','due_today'].includes(next.reason)||!['all','urgent','high','normal','low'].includes(next.priority)||!['due_asc','urgency_desc','assignee_asc'].includes(next.sort)||!(next.assigneeMembershipId===null||next.assigneeMembershipId===filters.assigneeMembershipId||page?.assignees.includes(next.assigneeMembershipId)))return Promise.resolve(false);filters={...next};navigationError='';return priorityRead(generation)},
  more(){if(!current()||busy||priorityLoading||assigneeLoading||!has('tasks.read')||!page?.nextCursor)return Promise.resolve(false);return priorityRead(generation,page.nextCursor,page)},
  async moreAssignees(){
   if(!current()||busy||priorityLoading||assigneeLoading||!has('tasks.read')||!page?.assigneeNextCursor)return false;
   const token=generation,parent=page,cursor=page.assigneeNextCursor;assigneeLoading=true;assigneeError='';emit();
   try{const result=await sdk.listPriorities({...filters,cursor:null,assigneeCursor:cursor,limit:25});if(!valid(token)||page!==parent)return false;if(result.assigneeNextCursor===cursor)throw Object.assign(Error(),{status:409});page=Object.freeze({...parent,assignees:Object.freeze([...new Set([...parent.assignees,...result.assignees])]),assigneeNextCursor:result.assigneeNextCursor});return true}
   catch(error){if(!valid(token))return false;if(error.status===401){await unauthorized(error);return false}if(error.status===403){page=null;summary=null;summaryGeneration++;summaryLoading=false;summaryError='changed';capabilities=capabilities.filter(c=>c!=='tasks.read');priorityError='denied'}else if(error.status===409){page=null;priorityError='changed'}else assigneeError='readError';return false}
   finally{if(valid(token)){assigneeLoading=false;emit()}}
  },
  refreshPriorities(){if(!current()||busy||priorityLoading||assigneeLoading||!has('tasks.read'))return Promise.resolve(false);return priorityRead(generation)},
  guard(source,row,action){
    const projection=()=>source==='priority'?page:summary;
    const parent=projection(),token=generation;
    const present=()=>source==='priority'?page?.items.includes(row):source==='claim'?summary?.claims.items.includes(row):
      source==='task'?summary?.tasks.items.includes(row):summary?.activity.items.includes(row);
    const proof=()=>valid(token)&&verified&&!busy&&!priorityLoading&&!assigneeLoading&&!summaryLoading&&parent===projection()&&present();
    return ()=>{if(!proof())return false;void api.open(action,row,source,proof);return true;};
  },
  async open(kind,row,source,selectionCurrent=()=>true){if(!current())return;const token=generation,proof=()=>valid(token)&&selectionCurrent();navigationError='';try{if(onNavigate)await onNavigate(kind,row,source,proof);else if(kind==='portal_request')await onOpenPortalRequest(row.claimId,row.sourceReference.id,proof);else if(kind==='claim_note')await onOpenNote(row.claimId,row.sourceReference.id,proof);else if(kind==='calendar_event')await onOpenCalendarEvent(row.claimId,row.sourceReference.id,proof);else if(kind==='document')await onOpenDocument(row.claimId,row.sourceReference.id,proof);else if(kind==='task')await onOpenTask(row.sourceReference?.kind==='task'?row.sourceReference.id:row.id,proof);else await onOpenClaim(row.claimId??row.id,proof)}catch(error){if(!proof())return;if(error.status===401){await unauthorized(error);return}if([403,404,409].includes(error.status)){generation++;clear();summaryError=priorityError='changed'}else navigationError='openError';emit()}},
  dispose(){alive=false;generation++;clear();listeners.clear()}
 };
 return Object.freeze(api);
}
