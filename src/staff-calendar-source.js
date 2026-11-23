const uuid=/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const owners=new WeakMap();
function current(context,scope){return Boolean(scope&&context.staffClaimDetailReadIdentity===scope&&scope.current?.()&&context.staffClaimsView==='detail'&&context.staffCapabilitiesVerified&&context.staffCalendarRead&&context.staffClaimsDetail?.id===scope.claimId&&context.staffClaimsDetail?.clientId===scope.clientId)}
export function currentStaffCalendarSource(context){const scope=context.staffClaimDetailReadIdentity;if(!current(context,scope)){if(scope)scope.calendarSource=null;return null}const state=scope.calendarSource??null;if(state&&owners.get(state)!==scope){scope.calendarSource=null;return null}return state}
export async function loadStaffCalendarSource(context,eventId){
 if(!uuid.test(eventId||''))throw new TypeError('A valid Calendar source is required.');
 const scope=context.staffClaimDetailReadIdentity;if(!current(context,scope))return false;
 const state={id:eventId,record:null,error:'',loading:true};owners.set(state,scope);scope.calendarSource=state;
 const own=()=>current(context,scope)&&scope.calendarSource===state;context.renderStaffAuthGate();
 try{const client=await context.staffClaimsClientForSession();if(!own())return false;const record=await client.readCalendarEvent(scope.claimId,eventId);if(!own())return false;if(record.id!==eventId||record.claimId!==scope.claimId)throw Object.assign(Error('Calendar source changed.'),{status:409});state.record=record;return true}
 catch(error){if(!own())return false;state.record=null;if(error.status===401){state.error='denied';await context.handleStaffCalendarUnauthorized(error,scope.generation)}else if(error.status===403){state.error='denied';context.redactStaffCalendarAfterDeniedRead(context.uiLanguage==='en'?'Calendar access changed. Verify permissions.':'El acceso al calendario cambió. Verifica los permisos.')}else if([404,409].includes(error.status)){state.error='changed';context.staffCalendarData=null;context.staffCalendarPagination=null}else state.error='readError';return false}
 finally{if(context.staffClaimDetailReadIdentity===scope&&scope.calendarSource===state&&scope.current?.()){state.loading=false;context.renderStaffAuthGate()}}
}
