import{assertStaffDocumentReadCapability}from'./read-access-denied.js';
import{clientAssetId}from'./staff-client-asset-sdk.js';
const fail=status=>Object.assign(Error('Current apply targets could not be verified.'),{status});
export const policyApplyAuthoritySignature=caps=>JSON.stringify([caps.role,[...caps.capabilities].sort(),caps.accessPolicy]);
export const policyApplyTargetSignature=targets=>JSON.stringify([targets.client,...['properties','policies','mortgages','claims'].map(k=>[...targets[k]].sort((a,b)=>a.id.localeCompare(b.id))),targets.workflow]);
export async function readStaffPolicyApplyPage({client,clientId,documentId,draftId,version,role,targets,authority,cursors=[],sourceRelationships,current}){
 if(![clientId,documentId,draftId].every(clientAssetId)||!Number.isSafeInteger(version)||version<1||typeof current!=='function')throw TypeError('Invalid apply page scope.');
 const cursor=targets.policyholdersNextCursor;if(typeof cursor!=='string'||!cursor||cursors.includes(cursor))throw fail(409);if(!current())return null;
 const caps=await client.readCapabilitiesSnapshot();if(!current())return null;if(caps.role!==role)throw fail(401);if(!caps.capabilities.includes('clients.read'))throw Object.assign(fail(403),{clientParentDenied:true});assertStaffDocumentReadCapability(caps);if(!['documents.review_extraction','clients.write','claims.write'].every(k=>caps.capabilities.includes(k)))throw fail(403);if(role!=='agency_admin'&&caps.accessPolicy?.mortgageVisibility!=='visible')throw fail(404);if(policyApplyAuthoritySignature(caps)!==authority)throw fail(409);
 if(sourceRelationships){const source=await client.readPolicyDocument(clientId,documentId,current);if(!current())return null;if(source.id!==documentId||source.clientId!==clientId||source.documentType!=='policy_source')throw fail(404);if(source.status!=='available_internal'||source.scanStatus!=='clean'||source.classification!=='internal'||source.visibility!=='internal'||['propertyId','policyId','claimId'].some(key=>(source[key]??null)!==(sourceRelationships[key]??null)))throw fail(409)}
 const draft=await client.readPolicyExtractionDraft(clientId,documentId,draftId);if(!current())return null;if(draft.id!==draftId||draft.clientId!==clientId||draft.documentId!==documentId)throw fail(404);if(draft.version!==version||draft.status!=='approved')throw fail(412);
 const page=await client.readPolicyExtractionApplyTargets(clientId,documentId,draftId,{policyholderCursor:cursor,policyholderLimit:50});if(!current())return null;
 if(policyApplyTargetSignature(page)!==policyApplyTargetSignature(targets)||new Set(page.policyholders.map(h=>h.id)).size!==page.policyholders.length||page.policyholders.some(h=>targets.policyholders.some(old=>old.id===h.id))||page.policyholdersNextCursor&&(page.policyholdersNextCursor===cursor||cursors.includes(page.policyholdersNextCursor)))throw fail(409);
 return{...page,policyholders:[...targets.policyholders,...page.policyholders],policyholderCursors:[...cursors,cursor]};
}
