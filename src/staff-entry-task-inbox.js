import {createStaffTaskInbox} from './staff-task-inbox.js';
import {createStaffClaimsWorkspace} from './staff-claims-workspace.js';
import {staffMembershipFetch} from './staff-membership-fetch.js';

export async function mountStaffEntryTaskInbox({workspace,session,current,t,onSessionExpired,onParent,previous,initialTaskId=null}){
  const owner=session.snapshot,agency=owner.selectedAgency,cycle=new AbortController();
  const scoped=staffMembershipFetch(fetch,agency.membershipId);
  const client=createStaffClaimsWorkspace({agencyId:agency.agencyId,fetchImpl:(url,options)=>scoped(url,{...options,
    signal:AbortSignal.any([cycle.signal,AbortSignal.timeout(15000),...(options?.signal?[options.signal]:[])])})});
  const root=document.createElement('div');root.dataset.staffTaskInbox='';workspace.append(root);
  const caps=()=>client.readCapabilitiesSnapshot();
  const scope=s=>JSON.stringify([s.role,s.accessPolicyVersion,s.accessPolicy,[...s.capabilities].sort()]);
  const initial=await caps();
  if(!current()){cycle.abort();return;}
  const available=previous?.owner===owner&&previous.scope===scope(initial)?previous:null;
  const checked={...client,async readTasks(...args){
    const before=await caps();
    if(!before.capabilities.includes('tasks.read'))throw Object.assign(Error(t('Permiso de tareas retirado.','Task access was removed.')),{status:403});
    const result=await client.readTasks(...args),after=await caps();
    if(!current()||before.role!==agency.role||scope(before)!==scope(after))throw Object.assign(Error(t('Cambió el acceso a las tareas.','Task access changed.')),{status:403});
    return result;
  }};
  let activeLink=0;
  const openParent=async(kind,parentId,taskId,sourceCurrent)=>{
    const serial=++activeLink;
    try{
      const before=await caps(),task=await client.readTask(taskId);
      if(!current()||!sourceCurrent()||serial!==activeLink||task[kind+'Id']!==parentId||!before.capabilities.includes(kind==='client'?'clients.read':'claims.read'))return;
      const parent=kind==='client'?await client.readClient(parentId):await client.read(parentId),after=await caps();
      if(!current()||!sourceCurrent()||serial!==activeLink||parent.id!==parentId||scope(before)!==scope(after))return;
      onParent({kind,sourceCurrent,id:parentId,clientId:parent.clientId,returnState:{owner,scope:scope(after),...inbox.navigation(),taskId}});
    }catch(e){if(!current()||serial!==activeLink)return;if(e.status===401)onSessionExpired();else await inbox.refresh();}
  };
  const inbox=createStaffTaskInbox({client:checked,getContext:()=>current()?owner:null,commandStorage:()=>window.sessionStorage,initialTaskId:initialTaskId??null,
    onAuthError:()=>current()&&onSessionExpired(),initialLayout:available?.layout,initialFilters:available,
    onOpenClient:(id,taskId,live)=>openParent('client',id,taskId,live),onOpenClaimTask:(id,taskId,live)=>openParent('claim',id,taskId,live)});
  const ready=inbox.mount(root).then(()=>{
    if(current()&&available?.taskId)(root.querySelector('[data-inbox-task-open="'+available.taskId+'"]')||root.querySelector('input[name=q]'))?.focus();
  });
  return {ready,dispose(){activeLink++;cycle.abort();inbox.dispose();root.remove();}};
}
