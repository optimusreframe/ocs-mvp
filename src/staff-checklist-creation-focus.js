// Run only after the owned operation has rendered its final current Claim view.
export function focusStaffChecklistCreationOutcome(context,{current,pending=false}={}){
 if(typeof current!=='function'||!current()||!context.staffTasksRead)return;
 const root=context.staffAuthGate,query=selector=>root?.querySelector?.(selector);
 const target=pending?query('[data-staff-checklist-intent-action="read"]:not([disabled])'):query('[data-staff-checklist-proof]')??query('.ocs-staff-claim-tasks > p[role="status"]');
 if(!target)return;
 if(target.tagName!=='BUTTON')target.tabIndex=-1;
 target.focus?.({preventScroll:true});target.scrollIntoView?.({block:'nearest',inline:'nearest'});
}
