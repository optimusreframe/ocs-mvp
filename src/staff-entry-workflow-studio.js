import {createStaffWorkflowStudio} from './staff-workflow-studio.js';

export async function mountStaffEntryWorkflowStudio({workspace,client,current,getContext,onSessionExpired,onAuthError=onSessionExpired,getStorage}){
  const origin=getContext(),agency=origin?.selectedAgency,doc=workspace.ownerDocument??globalThis.document;
  let disposed=false,studio;
  const live=()=>!disposed&&current()&&getContext()===origin&&origin.mode==='workspace-unavailable'
    &&origin.selectedAgency===agency&&agency?.agencyId&&agency?.membershipId;
  const empty=Object.freeze({dispose(){disposed=true;}});
  if(!live())return empty;
  const sdk=await client.workflows();
  if(!live())return empty;
  studio=createStaffWorkflowStudio({sdk,capabilities:()=>client.readCapabilitiesSnapshot(),getContext,onAuthError,doc,getStorage});
  studio.mount(workspace);
  return Object.freeze({
    studio,
    dispose(){if(disposed)return;disposed=true;studio.dispose();},
  });
}
