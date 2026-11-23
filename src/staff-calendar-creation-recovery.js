import {staffClaimCustomValuesPending} from './staff-claim-custom-values-state.js';
import {readCalendarCreationJournal,retainCalendarCreationJournal,retireCalendarCreationJournal,calendarCreationFieldsDigest,calendarCreationStorageError} from './staff-calendar-creation-journal.js';
import {staffTaskMutationPending} from './staff-task-mutation-state.js';
import {captureCalendarMutationFocus} from './calendar-mutation-focus.js';
const UUID=/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const copy={
 pending:['Hay una creación de cita sin resolver en esta pestaña. Consulta su resultado antes de iniciar otra.','An appointment creation remains unresolved in this tab. Check its result before starting another.'],
 read:['Consultar cita pendiente','Check pending appointment'],cancel:['Cancelar intento de cita','Cancel appointment attempt'],
 unknown:['El resultado sigue sin confirmar. Consulta de nuevo o cancela el intento; no crees otra cita.','The result is still unconfirmed. Check again or cancel the attempt; do not create another appointment.'],
 created:['La cita se confirmó. No repitas la creación.','The appointment was confirmed. Do not repeat its creation.'],
 cancelled:['El intento quedó cancelado. Puedes iniciar otra cita.','The attempt was cancelled. You can start another appointment.'],
 storage:[calendarCreationStorageError,'The stored appointment attempt could not be verified. Creation remains blocked.'],
 mismatch:['El intento de cita pendiente no coincide. Consulta su resultado o cancela el intento.','The pending appointment attempt does not match. Check its result or cancel the attempt.'],
};
export const staffCalendarCreationText=(key,language=globalThis.document?.documentElement?.lang)=>copy[key]?.[language==='en'?1:0]??'';
export function translateStaffCalendarCreationText(text,language){const pair=Object.values(copy).find(values=>values.includes(text));if(pair)return pair[language==='en'?1:0];for(const prefix of copy.created){if(text.startsWith(prefix+' ')){const tail=text.slice(prefix.length+1);return staffCalendarCreationText('created',language)+' '+(translateStaffCalendarCreationText(tail,language)??tail);}}return null;}
export function captureStaffCalendarCreationScope(context){
 const auth=context.staffAuthSession?.snapshot,a=auth?.selectedAgency,claimId=context.staffClaimsDetail?.id,claimsGeneration=context.staffClaimsGeneration,generation=context.staffCalendarMutationGeneration;
 const identity={agencyId:a?.agencyId,membershipId:a?.membershipId,role:a?.role};
 const current=()=>Boolean(auth&&auth.mode==='workspace-unavailable'&&context.staffAuthSession?.snapshot===auth&&auth.selectedAgency===a&&[identity.agencyId,identity.membershipId,claimId].every(v=>UUID.test(v||''))&&['agency_admin','adjuster','assistant','accounting'].includes(identity.role)&&Object.keys(identity).every(k=>a[k]===identity[k])&&context.staffClaimsDetail?.id===claimId&&context.staffClaimsGeneration===claimsGeneration&&context.staffCalendarMutationGeneration===generation&&context.staffClaimDetailReadIdentity?.current?.()!==false);
 return {claimId,claimsGeneration,current,permitted:()=>current()&&context.staffCapabilitiesVerified&&context.staffCalendarRead&&context.staffCalendarWrite};
}
function validateRecord(event,claimId,id){if(!event||event.claimId!==claimId||event.id!==id||!UUID.test(id||'')||!Number.isSafeInteger(event.version)||event.version<1)throw new Error('La cita no pasó la validación del cliente.');return event;}
function markerCurrent(context,marker){const now=readCalendarCreationJournal(context);return !now.error&&now.marker&&['version','key','digest','role','createdAt'].every(k=>now.marker[k]===marker[k]);}
function journalError(error){if(error.message===calendarCreationStorageError)return new Error(staffCalendarCreationText('storage'));if(error.message==='El intento de cita pendiente no coincide. Consulta su resultado o cancela el intento.')return new Error(staffCalendarCreationText('mismatch'));return error;}
export async function dispatchStaffCalendarCreation(context,operation,client){
 const frame=operation.creationFrame,current=()=>operation.isCurrent()&&frame?.permitted()&&!(staffTaskMutationPending(context)||staffClaimCustomValuesPending(context));
 const verify=async()=>{if(!current()||context.staffClaimDetailReadIdentity?.calendarCommands?.blocksCreation())throw Object.assign(new Error('El acceso cambió antes de enviar la operación.'),{status:403});const owner=context.staffClaimDetailReadIdentity?.calendarCommands;if(owner&&(!operation.calendarCivilProof||!await owner.checkCreationAuthority(operation.calendarCivilProof)||!current()))throw Object.assign(new Error(globalThis.document?.documentElement?.lang==='en'?'Access or agency timezone changed. Verify Calendar and enter the dates again.':'Cambió el acceso o la zona horaria. Verifica el calendario y prepara las fechas de nuevo.'),{status:409});};
 let phase='resolve';
 try{
  await verify();const digest=await calendarCreationFieldsDigest(operation.payload);await verify();const marker=retainCalendarCreationJournal(context,operation.key,digest);await verify();
  const result=await client.readCalendarCreationIntent(frame.claimId,operation.key);await verify();
  if(!markerCurrent(context,marker))throw new Error(staffCalendarCreationText('mismatch'));
  if(result.state==='cancelled'){retireCalendarCreationJournal(context,operation.key);throw Object.assign(new Error(staffCalendarCreationText('cancelled')),{status:409});}
  let event;
  if(result.state==='created'){event=await client.readCalendarEvent(frame.claimId,result.eventId);await verify();validateRecord(event,frame.claimId,result.eventId);}
  else if(result.state==='unknown'){phase='write';event=await client.createCalendarEvent(frame.claimId,operation.payload,operation.key);await verify();validateRecord(event,frame.claimId,event?.id);}
  else throw new Error('La cita no pasó la validación del cliente.');
  if(!markerCurrent(context,marker))throw new Error(staffCalendarCreationText('mismatch'));retireCalendarCreationJournal(context,operation.key);return event;
 }catch(error){const safe=journalError(error);if(phase!=='write'&&[401,403,404].includes(error.status))safe.calendarIntentReadDenied=true;throw safe;}
}
export async function recoverStaffCalendarCreationWithContext(context,{cancel=false}={}, {denied=async()=>{},document=globalThis.document}={}){
 const frame=captureStaffCalendarCreationScope(context),journal=readCalendarCreationJournal(context),key=journal.marker?.key;
 if(!key||journal.error||!frame.permitted()||context.staffCalendarSaving||(staffTaskMutationPending(context)||staffClaimCustomValuesPending(context))||context.staffCalendarPendingMutation&&context.staffCalendarPendingMutation.kind!=='create')return;
 const current=()=>frame.permitted()&&markerCurrent(context,journal.marker)&&!(staffTaskMutationPending(context)||staffClaimCustomValuesPending(context));
 const focus=captureCalendarMutationFocus(document??{activeElement:null},()=>frame.current()&&context.staffCapabilitiesVerified&&context.staffCalendarRead);
 context.staffCalendarSaving=true;context.staffCalendarError='';let confirmed=false;
 try{
  context.renderStaffAuthGate();const client=await context.staffClaimsClientForSession();if(!current())return;
  const result=cancel?await client.cancelCalendarCreationIntent(frame.claimId,key):await client.readCalendarCreationIntent(frame.claimId,key);if(!current())return;
  if(result.state==='unknown'){context.staffCalendarMessage=staffCalendarCreationText('unknown');return;}
  if(result.state==='created'){const event=await client.readCalendarEvent(frame.claimId,result.eventId);if(!current())return;validateRecord(event,frame.claimId,result.eventId);}
  else if(result.state!=='cancelled')throw new Error('La cita no pasó la validación del cliente.');
  confirmed=result.state==='created';retireCalendarCreationJournal(context,key);
  context.staffCalendarPendingMutation=null;context.staffCalendarFormOpen=false;context.staffCalendarEditing=null;context.staffCalendarFormDraft=null;context.staffCalendarMessage=staffCalendarCreationText(confirmed?'created':'cancelled');
  if(confirmed){context.refreshStaffActivity();context.staffCalendarLoading=false;await context.loadStaffClaimCalendar();}
 }catch(error){if(frame.current()){
   if([401,403,404].includes(error.status)){await denied(error,frame);return;}
   context.staffCalendarError=confirmed?staffCalendarCreationText('created')+' '+journalError(error).message:journalError(error).message;
 }}finally{try{if(frame.current()){context.staffCalendarSaving=false;context.renderStaffAuthGate();focus.restore();}}finally{focus.dispose();}}
}
