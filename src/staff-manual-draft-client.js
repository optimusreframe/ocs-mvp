import{clientAssetId}from'./staff-client-asset-sdk.js';
const failure=(status,parent=false)=>Object.assign(Error('Current Client cannot prepare a manual policy draft.'),{status,...(parent?{clientParentDenied:true}:{})});
export async function readActiveManualDraftClient(client,clientId,current){
 if(!clientAssetId(clientId)||typeof current!=='function')throw TypeError('A current Client scope is required.');if(!current())return false;
 let parent;try{parent=await client.readClient(clientId)}catch(error){if(!current())return false;if([401,403,404].includes(error.status))error.clientParentDenied=true;throw error}if(!current())return false;
 if(parent?.id!==clientId)throw failure(404,true);if(parent.status!=='active')throw failure(409);return true;
}
export function createStaffManualDraftDenialHandler({current,getSession,redactParent,redactClaim=redactParent,redactDocument,redactDocuments=redactDocument,markExtractDenied,inspect}){
 return async(error,parent=false)=>{if(!current())return;const auth=getSession(),{agencyId,membershipId,role}=auth?.selectedAgency??{};
  if(error.status===403&&error.claimReadDenied===true)await redactClaim(error);else if(parent)redactParent(error);else if(error.status===403&&error.documentsReadDenied===true)redactDocuments(error);else{redactDocument(error);if(error.status===403)markExtractDenied()}
  const same=()=>getSession()===auth&&auth?.selectedAgency?.agencyId===agencyId&&auth?.selectedAgency?.membershipId===membershipId&&auth?.selectedAgency?.role===role;
  if(error.status===401&&same())await inspect();
 };
}
