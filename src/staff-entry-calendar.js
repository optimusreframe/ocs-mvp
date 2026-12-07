import {createStaffAgencyCalendarWorkspace} from './staff-agency-calendar-workspace.js';

export function mountStaffEntryCalendar({target,client,getContext,current,onAuthError,onOpenTask,getStorage,doc=globalThis.document,
  initialEventId=null,initialClaimId=null,onBack=null,backLabel=null}={}){
  const owner=getContext?.(),agency=owner?.selectedAgency;
  let disposed=false,calendar;
  const live=()=>!disposed&&Boolean(current?.())&&getContext?.()===owner&&owner?.mode==='workspace-unavailable'
    &&owner.selectedAgency===agency&&Boolean(agency?.agencyId&&agency?.membershipId&&agency?.role);
  const empty=Object.freeze({ready:Promise.resolve(false),dispose(){disposed=true;}});
  if(!target||!client||!live())return empty;

  const route=doc.createElement('section');route.dataset.staffEntryCalendarRoute='';
  const surface=doc.createElement('div');route.append(surface);
  let back=null,blockedNote=null;
  if(typeof onBack==='function'){
    const actions=doc.createElement('div');actions.className='actions';
    back=doc.createElement('button');back.type='button';back.className='btn';back.dataset.staffAgencyCalendarBack='';back.dataset.staffPortalCalendarBack='';
    back.textContent=backLabel??(doc.documentElement.lang==='en'?'Back to agency profile':'Volver al perfil de agencia');
    back.addEventListener('click',()=>{if(!live()||!calendar||calendar.controller.view().navigationBlocked)return;onBack()});
    blockedNote=doc.createElement('p');blockedNote.setAttribute('role','status');blockedNote.hidden=true;
    blockedNote.textContent=doc.documentElement.lang==='en'?'Finish or resolve the Calendar change before returning.':'Finaliza o resuelve el cambio del calendario antes de volver.';
    actions.append(back);route.append(actions,blockedNote);
  }
  target.append(route);
  calendar=createStaffAgencyCalendarWorkspace({client,getContext,onAuthError,onOpenTask,getStorage,doc,initialEventId,initialClaimId});
  calendar.mount(surface);
  const updateBack=()=>{
    if(!back||!calendar||disposed)return;
    const blocked=calendar.controller.view().navigationBlocked;
    back.disabled=blocked;
    blockedNote.hidden=!blocked;
  };
  const Observer=doc.defaultView?.MutationObserver??globalThis.MutationObserver;
  const observer=typeof Observer==='function'?new Observer(updateBack):null;
  observer?.observe(surface,{childList:true,subtree:true});
  const ready=calendar.ready.then(ok=>{
    if(!live())return false;
    updateBack();
    const destination=initialEventId?calendar.root.querySelector('[data-cal-detail]'):calendar.root.querySelector('[data-cal-focus="heading"]');
    destination?.focus?.({preventScroll:true});
    return ok;
  });
  return Object.freeze({calendar,route,ready,isCurrent:live,dispose(){if(disposed)return;disposed=true;observer?.disconnect();calendar.dispose();route.remove();}});
}
