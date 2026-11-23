import{currentStaffCalendarSource}from'./staff-calendar-source.js';
import {staffClaimCustomValuesPending} from './staff-claim-custom-values-state.js';
import {staffCalendarCreationPending,readCalendarCreationJournal} from './staff-calendar-creation-journal.js';
import {captureCalendarMutationFocus} from './calendar-mutation-focus.js';
import {staffTaskMutationPending} from './staff-task-mutation-state.js';

export function bindStaffCalendarEditorAction(context, source, {kind, event = null}, document = globalThis.document) {
 const auth=context.staffAuthSession?.snapshot, agency=auth?.selectedAgency;
 const identity={agencyId:agency?.agencyId,membershipId:agency?.membershipId,role:agency?.role};
 const claim=context.staffClaimsDetail?.id, claimsGeneration=context.staffClaimsGeneration, generation=context.staffCalendarGeneration;
 const view=context.staffClaimsView, data=context.staffCalendarData, filter=context.staffCalendarEventType;
 const formOpen=context.staffCalendarFormOpen, editing=context.staffCalendarEditing, eventVersion=event?.version;
 const current=()=>Boolean(!context.staffClaimDetailReadIdentity?.calendarCommands?.blocksCreation()&&claim&&auth&&identity.agencyId&&identity.membershipId&&identity.role&&context.staffAuthSession?.snapshot===auth
  &&Object.keys(identity).every(key=>context.staffAuthSession?.snapshot?.selectedAgency?.[key]===identity[key])
  &&context.staffClaimsDetail?.id===claim&&context.staffClaimsGeneration===claimsGeneration&&context.staffCalendarGeneration===generation
  &&context.staffClaimsView===view&&context.staffCalendarData===data&&context.staffCalendarEventType===filter
  &&context.staffCapabilitiesVerified&&context.staffCalendarRead&&context.staffCalendarWrite
  &&!context.staffCalendarSaving&&!context.staffCalendarPendingMutation&&!(staffTaskMutationPending(context)||staffClaimCustomValuesPending(context))&&!readCalendarCreationJournal(context).marker&&!(kind==='toggle'&&!formOpen&&staffCalendarCreationPending(context)));
 return ()=>{
  if(!current()||source.isConnected===false||source.disabled||source.ownerDocument&&source.ownerDocument!==document||source.closest?.('[hidden],[inert],[aria-hidden="true"]')||context.staffCalendarFormOpen!==formOpen||context.staffCalendarEditing!==editing)return false;
  if(kind==='edit'&&(!event?.id||event.claimId!==claim||!Number.isSafeInteger(eventVersion)||eventVersion<1||event.version!==eventVersion||event.status!=='scheduled'||!(data?.events?.includes(event)||currentStaffCalendarSource(context)?.record===event)))return false;
  if(kind==='close'&&!formOpen)return false;
  if(!['edit','toggle','close'].includes(kind))return false;
  const opening=kind==='edit'||kind==='toggle'&&!formOpen;
  const targetKey=opening?'form:title':editing?'edit:'+editing.id:'form:toggle';
  const focus=captureCalendarMutationFocus(document,current,{origin:source,targetKey});
  try{
   if(kind==='edit')context.beginStaffCalendarEdit(event);
   else{
    context.staffCalendarFormDraft=null;context.staffCalendarFormOpen=opening;context.staffCalendarEditing=null;context.staffCalendarError='';
    context.renderStaffAuthGate();
   }
   focus.restore();return true;
  }finally{focus.dispose();}
 };
}
