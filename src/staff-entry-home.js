import {createStaffHomeWorkspace} from './staff-home-workspace.js';

import {isHomeActivitySource,activitySourceAllowed,readHomeActivitySource} from './staff-entry-home-source.js';

const stale=()=>Object.assign(Error('Agency home access changed'),{status:409});
export const homeScope=caps=>JSON.stringify([caps.role,caps.accessPolicyVersion,caps.accessPolicy,[...caps.capabilities].sort()]);

export function homeRouteAvailable(source,row,kind,caps){
  if(kind==='task'&&['priority','task'].includes(source)&&row.claimId===null){
    return caps.includes('tasks.read')&&(row.clientId===null||Boolean(row.clientId)&&caps.includes('clients.read'));
  }
  if(!caps.includes('claims.read')||source==='activity'&&!caps.includes('activity.read'))return false;
  if(source==='activity'&&isHomeActivitySource(kind))return Boolean(row.claimId&&row.objectType===kind&&row.sourceReference?.kind===kind&&row.sourceReference.id&&activitySourceAllowed(kind,caps));
  if(source==='activity'&&(kind==='claim'?row.objectType!=='claim':
    kind!=='task'||row.objectType!=='task'||row.sourceReference?.kind!=='task'||!row.sourceReference.id))return false;
  if((source==='priority'||source==='task'||kind==='task')&&!caps.includes('tasks.read'))return false;
  return (kind==='claim'||kind==='task')&&Boolean(source==='claim'?row.id:row.claimId);
}

export function mountStaffEntryHome({workspace,client,current,getContext,onSessionExpired,onDestination,returnState=null}){
  const origin=getContext(),role=origin.selectedAgency.role;
  const {agencyId,membershipId}=origin.selectedAgency;
  let scope=null,view,disposed=false,opening=0,stopReturnFocus;
  const live=()=>!disposed&&current()&&getContext()===origin;
  const sameReturnScope=()=>returnState?.owner===origin&&returnState.agencyId===agencyId
    &&returnState.membershipId===membershipId&&returnState.role===role&&returnState.scope===scope;
  async function snapshot(){
    if(!live())throw stale();
    const data=await client.readCapabilitiesSnapshot();
    if(!live())throw stale();
    if(data.role!==role)throw Object.assign(Error('Membership changed'),{status:401});
    return data;
  }
  async function authorize(expected,refreshChanged=false){
    const caps=await snapshot();
    if(homeScope(caps)!==expected||scope!==expected){
      if(live()&&scope===expected){scope=null;view.controller.invalidate();if(refreshChanged)await view.controller.refresh();}
      throw stale();
    }
    return caps;
  }
  const adapter={
    async capabilities(){const caps=await snapshot();scope=homeScope(caps);return caps.capabilities;},
    async home(){
      const expected=scope,sdk=await client.home();
      async function read(query){
        await authorize(expected);
        try{
          const result=await query();await authorize(expected);return result;
        }catch(error){
          if(error.status===403)await authorize(expected);
          throw error;
        }
      }
      return {readSummary:()=>read(()=>sdk.readSummary()),listPriorities:q=>read(()=>sdk.listPriorities(q))};
    },
  };
  async function navigate(kind,row,source,proof){
    const ticket=++opening,expected=scope,active=()=>live()&&ticket===opening&&proof();
    const exactSource=source==='activity'&&isHomeActivitySource(kind);
    try{
      const caps=await authorize(expected,exactSource);
      if(!active())return;
      if(!homeRouteAvailable(source,row,kind,caps.capabilities))throw stale();
      const claimId=source==='claim'?row.id:row.claimId;
      const taskId=kind==='task'?(source==='activity'?row.sourceReference.id:row.id):null;
      let clientId=null,reference=null;
      if(taskId){
        const task=await client.readTask(taskId);
        if(!active())return;
        const expectedClient=claimId?null:row.clientId;
        if(task.id!==taskId||task.claimId!==claimId||task.clientId!==expectedClient)throw stale();
        clientId=expectedClient;
      }
      if(claimId){
        const claim=await client.read(claimId);if(!active())return;
        if(claim.id!==claimId)throw stale();
        clientId=claim.clientId;
        if(exactSource){
          reference={kind,id:row.sourceReference.id,claimId,eventId:row.id};
          await readHomeActivitySource(client,reference,caps);if(!active())return;
          const after=await client.read(claimId,clientId);if(!active())return;
          if(after.id!==claimId||after.clientId!==clientId||after.version!==claim.version)throw stale();
        }
      }else if(clientId){
        const parent=await client.readClient(clientId);if(!active())return;
        if(parent.id!==clientId)throw stale();
      }
      await authorize(expected,exactSource);
      if(active())await onDestination({claimId,clientId,taskId,source:reference,scope:expected,
        returnState:{owner:origin,agencyId,membershipId,role,scope:expected,focusEvent:reference?.eventId??null,
          focusPriorityTask:source==='priority'?taskId:null,filters:view.controller.state.filters}},active);
    }catch(e){
      if(exactSource&&active()&&[403,404,409].includes(e.status)){await view.controller.refresh();return;}
      throw e;
    }
  }
  view=createStaffHomeWorkspace({document:workspace.ownerDocument,client:adapter,getContext:()=>live()?origin:null,
    restoreFilters:()=>sameReturnScope()?{...returnState.filters}:null,
    supportsRoute:homeRouteAvailable,onAuthError:onSessionExpired,onNavigate:navigate});
  view.mount(workspace);view.focus();
  if(returnState?.focusEvent||returnState?.focusPriorityTask){
    const doc=workspace.ownerDocument,priority=Boolean(returnState.focusPriorityTask);
    const key=priority?'priority-'+returnState.focusPriorityTask:'activity-'+returnState.focusEvent;
    const cancel=()=>{unsubscribe();for(const type of ['pointerdown','keydown','focusin'])doc.removeEventListener?.(type,interact,true);};
    const interact=e=>{if(e.type!=='focusin'||e.target!==doc.body&&e.target?.dataset?.homeFocus!=='heading')cancel();};
    const unsubscribe=view.controller.subscribe(()=>{
      const s=view.controller.state;
      if(s.busy||s.summaryLoading||s.priorityLoading)return;
      cancel();if(!live())return;
      const controls=[...workspace.querySelectorAll('[data-home-focus]')];
      const enabled=name=>controls.find(n=>n.dataset.homeFocus===name&&!n.disabled);
      const original=(priority?sameReturnScope():returnState.owner===origin)&&enabled(key);
      const fallback=priority&&sameReturnScope()&&enabled('reason');
      (original||fallback||enabled('heading'))?.focus();
    });
    for(const type of ['pointerdown','keydown','focusin'])doc.addEventListener?.(type,interact,true);
    stopReturnFocus=cancel;
  }
  return {dispose(){disposed=true;opening++;stopReturnFocus?.();view.dispose();}};
}
