export function captureInboxPermissionFocus(container,trigger,isCurrent){
  const doc=container?.ownerDocument??globalThis.document;
  if(!doc||doc.activeElement!==trigger||!doc.addEventListener)return()=>false;
  let abandoned=false,finished=false;
  const onInteraction=event=>{if(event.target!==trigger)abandoned=true;};
  for(const type of['focusin','pointerdown','keydown'])doc.addEventListener(type,onInteraction,true);
  return()=>{
    if(finished)return false;finished=true;for(const type of['focusin','pointerdown','keydown'])doc.removeEventListener(type,onInteraction,true);
    if(abandoned||!isCurrent()||container.isConnected===false||doc.activeElement!==doc.body)return false;
    const next=container.querySelector('.staff-task-filters [name="q"]')??container.querySelector('[data-inbox-permission-recheck]');
    if(!next||next.disabled||next.isConnected===false)return false;next.focus({preventScroll:true});return true;
  };
}

export function captureInboxInitialTaskFocus(container,isCurrent,{document=container?.ownerDocument??globalThis.document,onAbandon=()=>{}}={}){
 const origin=document?.activeElement;let abandoned=false,finished=false;
 const stop=()=>{for(const type of['focusin','pointerdown','keydown'])document?.removeEventListener?.(type,interact,true)};
 const interact=event=>{if(event.type!=='focusin'||event.target!==origin){abandoned=true;onAbandon()}};
 if(document?.addEventListener)for(const type of['focusin','pointerdown','keydown'])document.addEventListener(type,interact,true);
 return Object.freeze({cancel(){if(finished)return;finished=true;stop()},finish(){if(finished)return false;finished=true;stop();if(abandoned||!isCurrent()||container?.isConnected===false||document?.activeElement!==origin&&document?.activeElement!==document?.body)return false;const title=container?.querySelectorAll?.('[data-inbox-detail-title]')?.[0];if(!title||title.isConnected===false||typeof title.focus!=='function')return false;title.focus();return document.activeElement===title}});
}

export function captureInboxFilterFocus(container,isCurrent,{document=container?.ownerDocument??globalThis.document}={}){
 const active=document?.activeElement,filters=container?.querySelector?.('.staff-task-filters'),names=['q','status','sort'];
 if(!isCurrent()||!filters?.contains?.(active)||!names.includes(active?.name))return()=>false;
 const name=active.name,selection=[active.selectionStart,active.selectionEnd],draft=new Map(names.map(key=>[key,filters.querySelector(`[name="${key}"]`)?.value]));
 return()=>{if(!isCurrent()||container.isConnected===false||document.activeElement!==active&&document.activeElement!==document.body)return false;const nextFilters=container.querySelector('.staff-task-filters'),next=nextFilters?.querySelector(`[name="${name}"]`);if(!next||next.disabled||next.isConnected===false)return false;for(const[key,value]of draft){const field=nextFilters.querySelector(`[name="${key}"]`);if(field&&!field.disabled&&value!==undefined)field.value=value}next.focus();if(Number.isInteger(selection[0])&&typeof next.setSelectionRange==='function')try{next.setSelectionRange(...selection)}catch{}return document.activeElement===next};
}
