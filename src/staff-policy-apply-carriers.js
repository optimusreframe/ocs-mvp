import{assertStaffDocumentReadCapability}from'./read-access-denied.js';
import{readActiveManualDraftClient}from'./staff-manual-draft-client.js';
import{clientAssetId}from'./staff-client-asset-sdk.js';
import{policyApplyAuthoritySignature,policyApplyTargetSignature}from'./staff-policy-apply-page.js';
const fail=status=>Object.assign(Error('Current approved Carrier selection could not be verified.'),{status});
export async function readStaffPolicyApplyCarriers({client,clientId,documentId,draftId,version,role,targets,authority,sourceRelationships,catalog=null,current}){
 if(![clientId,documentId,draftId].every(clientAssetId)||!Number.isSafeInteger(version)||version<1||typeof current!=='function'||typeof client.carriers!=='function')throw TypeError('A fixed approved Carrier selection owner is required.');if(!current())return null;
 const cursor=catalog?.nextCursor??null;if(catalog&&(!cursor||catalog.seen.includes(cursor)))throw fail(409);
 const caps=await client.readCapabilitiesSnapshot();if(!current())return null;if(caps.role!==role)throw fail(401);if(!caps.capabilities.includes('clients.read'))throw Object.assign(fail(403),{clientParentDenied:true});assertStaffDocumentReadCapability(caps);if(!['clients.write','documents.review_extraction'].every(k=>caps.capabilities.includes(k)))throw fail(403);if(role!=='agency_admin'&&caps.accessPolicy?.mortgageVisibility!=='visible')throw fail(404);if(policyApplyAuthoritySignature(caps)!==authority)throw fail(409);
 if(!await readActiveManualDraftClient(client,clientId,current)||!current())return null;
 const source=await client.readPolicyDocument(clientId,documentId,current);if(!current())return null;if(source.id!==documentId||source.clientId!==clientId||source.documentType!=='policy_source')throw fail(404);if(source.status!=='available_internal'||source.scanStatus!=='clean'||source.classification!=='internal'||source.visibility!=='internal'||sourceRelationships&&['propertyId','policyId','claimId'].some(k=>(source[k]??null)!==(sourceRelationships[k]??null)))throw fail(409);
 const draft=await client.readPolicyExtractionDraft(clientId,documentId,draftId);if(!current())return null;if(draft.id!==draftId||draft.clientId!==clientId||draft.documentId!==documentId)throw fail(404);if(draft.version!==version||draft.status!=='approved'||!draft.acceptedFields.includes('policy.carrierName'))throw fail(412);
 const latest=await client.readPolicyExtractionApplyTargets(clientId,documentId,draftId);if(!current())return null;if(policyApplyTargetSignature(latest)!==policyApplyTargetSignature(targets))throw fail(409);
 const page=await client.carriers().list({cursor,status:'active'});if(!current())return null;const prior=catalog?.items??[],seen=catalog?.seen??[];if(page.nextCursor&&(page.nextCursor===cursor||seen.includes(page.nextCursor))||new Set(page.items.map(r=>r.id)).size!==page.items.length||page.items.some(r=>r.status!=='active'||prior.some(old=>old.id===r.id)))throw fail(409);
 return Object.freeze({items:Object.freeze([...prior,...page.items]),nextCursor:page.nextCursor,seen:Object.freeze(cursor?[...seen,cursor]:[])});
}
export async function verifyStaffPolicyApplyCarrier(client,clientId,draft,body,current){
 if(!Object.hasOwn(body,'carrierId')||body.carrierId===null)return true;if(!draft.acceptedFields.includes('policy.carrierName'))throw fail(422);const name=draft.candidates.policy?.carrierName?.value;
 if(body.policyId&&!body.createPolicy){const link=await client.clientAssets().carrierLink(clientId,body.policyId);if(!current())return false;if(link.policyVersion!==body.policyVersion)throw fail(412);if(link.carrierId===body.carrierId&&link.carrierVersion===body.carrierVersion&&link.carrierName===name)return true;}
 const row=await client.carriers().read(body.carrierId);if(!current())return false;if(row.status!=='active')throw fail(409);if(row.version!==body.carrierVersion)throw fail(412);if(row.displayName!==name)throw fail(422);return true;
}
