import {createStaffPortalInbox} from './staff-portal-inbox.js';
import {mountStaffEntryCalendar} from './staff-entry-calendar.js';

const denied=()=>Object.assign(Error('Calendar access changed.'),{status:403});

export function mountStaffEntryPortalInbox({target,client,getContext,current,onSessionExpired,getStorage,doc=globalThis.document,onPendingChange=()=>{},onOpenTask}={}){
  const owner=getContext?.(),agency=owner?.selectedAgency;
  let disposed=false,inbox,calendarView=null,handoff=null,opening=0;
  const live=()=>!disposed&&Boolean(current?.())&&getContext?.()===owner&&owner?.mode==='workspace-unavailable'
    &&owner.selectedAgency===agency&&Boolean(agency?.agencyId&&agency?.membershipId&&agency?.role);
  const empty=Object.freeze({ready:Promise.resolve(false),dispose(){disposed=true;}});
  if(!target||!client||!live())return empty;

  const route=doc.createElement('section');route.dataset.staffPortalInboxRoute='';route.className='ocs-staff-portal-inbox-route';
  const inboxHost=doc.createElement('div');inboxHost.dataset.staffPortalInboxHost='';route.append(inboxHost);target.append(route);
  const readScheduleZone=async()=>{
    if(!live())throw denied();
    const before=await client.readCapabilitiesSnapshot();
    if(!live()||before.role!==agency.role||!before.capabilities.includes('calendar.read'))throw denied();
    const sdk=await client.calendar(),zone=await sdk.context('events');
    if(!live())throw denied();
    const after=await client.readCapabilitiesSnapshot();
    if(!live()||after.role!==agency.role||!after.capabilities.includes('calendar.read'))throw denied();
    return zone;
  };

  async function openSource(saved,kind){
    if(!live()||!inbox)return;
    if(kind==='request'){
      if(saved?.requestId&&inbox.writer.state.committed===saved)await inbox.controller.open(saved.requestId);
      return;
    }
    const serial=++opening,proof=()=>live()&&serial===opening&&inbox.writer.state.committed===saved&&!inbox.writer.locked();
    if(kind!=='calendar'||saved?.kind!=='schedule'||!saved.recordId||!saved.claimId||!proof())return;
    try{
      inbox.beginHandoff();
      const caps=await client.readCapabilitiesSnapshot();
      if(!proof())return;
      if(caps.role!==agency.role||!['claims.read','portal_requests.read','calendar.read'].every(cap=>caps.capabilities.includes(cap)))throw denied();
      const event=await client.readCalendarEvent(saved.claimId,saved.recordId);
      if(!proof())return;
      if(event.id!==saved.recordId||event.claimId!==saved.claimId||event.eventType!=='appointment')throw Object.assign(Error('The current appointment changed.'),{status:409});
      handoff=doc.createElement('div');handoff.dataset.staffPortalCalendarHandoff='';route.append(handoff);inboxHost.hidden=true;
      calendarView=mountStaffEntryCalendar({target:handoff,client,getContext,current:live,onAuthError:onSessionExpired,getStorage,doc,
        onOpenTask,initialEventId:saved.recordId,initialClaimId:saved.claimId,
        onBack:()=>void returnToInbox(saved),backLabel:doc.documentElement.lang==='en'?'Back to Portal requests':'Volver a solicitudes Portal'});
      await calendarView.ready;
      if(!proof())return;
    }catch(error){
      calendarView?.dispose();calendarView=null;handoff?.remove();handoff=null;inboxHost.hidden=false;
      if(proof())await inbox.controller.denyWrite(error);
    }
  }

  async function returnToInbox(saved){
    if(!live()||!calendarView||calendarView.calendar.controller.view().navigationBlocked)return;
    opening++;
    calendarView.dispose();calendarView=null;handoff?.remove();handoff=null;inboxHost.hidden=false;
    try{await inbox.controller.open(saved.requestId)}catch{}
    if(!live()||disposed)return;
    const target=[...inboxHost.querySelectorAll('[data-portal-inbox-focus]')].find(node=>node.dataset.portalInboxFocus==='write-calendar-source');
    target?.focus?.({preventScroll:true});
  }

  inbox=createStaffPortalInbox({client,document:doc,getContext,readScheduleZone,writeStorage:getStorage,
    onOpenSource:openSource,onPendingChange,onAuthError:onSessionExpired,
    onContextChanged:()=>{if(live())void inbox.controller.refresh();else onSessionExpired?.()},
  });
  const ready=inbox.mount(inboxHost);
  return Object.freeze({route,inbox,get calendar(){return calendarView?.calendar??null},ready,
    isCurrent:live,dispose(){if(disposed)return;disposed=true;opening++;calendarView?.dispose();calendarView=null;inbox.dispose();route.remove();}});
}
