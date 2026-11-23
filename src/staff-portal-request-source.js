import{redactStaffClaimScopeAfterDeniedRead}from'./staff-claim-edit.js';
import{createStaffClaimCapabilityClient}from'./staff-claim-capability-client.js';
import{createStaffClaimPolicyObserver}from'./staff-claim-policy-receipt.js';
const uuid=/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i,owners=new WeakMap();
function identity(context,scope){return Boolean(scope&&context.staffClaimDetailReadIdentity===scope&&scope.current?.()&&context.staffClaimsView==='detail'&&context.staffClaimsDetail?.id===scope.claimId&&context.staffClaimsDetail?.clientId===scope.clientId)}
export function currentStaffPortalRequestSource(context){
 const scope=context.staffClaimDetailReadIdentity,state=scope?.portalRequestSource;
 if(!identity(context,scope)||!context.staffCapabilitiesVerified||state&&owners.get(state)!==scope){if(scope)scope.portalRequestSource=null;return null}
 if(state?.receipt&&state.receipt!==scope.policyReceipt){state.authorized=false;state.error='changed'}
 if(state&&!state.authorized)state.record=null;return state??null;
}
export async function loadStaffPortalRequestSource(context,requestId){
 if(!uuid.test(requestId||''))throw new TypeError('A valid Portal request source is required.');
 const scope=context.staffClaimDetailReadIdentity;if(!identity(context,scope)||!context.staffCapabilitiesVerified||scope.pending?.())return false;
 const state={id:requestId,record:null,error:'',loading:true,authorized:false,receipt:null};owners.set(state,scope);scope.portalRequestSource=state;
 const lease=()=>identity(context,scope)&&scope.portalRequestSource===state,own=()=>lease()&&context.staffCapabilitiesVerified&&(!state.receipt||state.receipt===scope.policyReceipt)&&!scope.pending?.();context.renderStaffAuthGate();
 let phase='metadata';
 try{
  const client=await context.staffClaimsClientForSession();if(!own())return false;
  const clientLease=createStaffClaimCapabilityClient(client,{current:own,role:scope.role,observeSnapshot:createStaffClaimPolicyObserver(context,{current:own,agencyId:scope.agencyId,clientId:scope.clientId,claimId:scope.claimId})});
  const snapshot=await clientLease.readCapabilitiesSnapshot();if(!own())return false;state.receipt=scope.policyReceipt;
  if(snapshot.role!==scope.role)throw Object.assign(Error('Portal request session changed.'),{status:401});
  if(!snapshot.capabilities.includes('claims.read'))throw Object.assign(Error('Claim access changed.'),{status:403,claimDenied:true});
  if(!snapshot.capabilities.includes('portal_requests.read'))throw Object.assign(Error('Portal request access changed.'),{status:403});
  phase='source';const row=await client.readPortalRequest(scope.claimId,requestId);if(!own())return false;
  if(row.id!==requestId||row.claimId!==scope.claimId)throw Object.assign(Error('Portal request source changed.'),{status:409});
  state.record=row;state.authorized=true;return true;
 }catch(error){if(!own())return false;state.record=null;state.authorized=false;
  if(error.status===401||error.claimDenied){state.error='denied';context.staffCapabilitiesVerified=false;await redactStaffClaimScopeAfterDeniedRead(context,error,{...scope,current:lease});}
  else state.error=phase==='metadata'&&!state.receipt?'readError':error.status===403?'denied':[404,409].includes(error.status)?'changed':'readError';return false;
 }finally{if(lease()){state.loading=false;context.renderStaffAuthGate();}}
}
