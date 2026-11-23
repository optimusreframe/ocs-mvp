import { createHash } from 'node:crypto';
import { resolveDocumentFieldMappings } from '../../packages/ocs-domain/src/document-templates.js';
import { readPrivateStorageObjectVerified } from './private-storage.js';
import { runPdfTemplateFormOperation } from './pdf-template-form-isolated.js';
const uuid=/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i,sha=/^[a-f0-9]{64}$/;
export function assertClaimSourceTemplateInput(body,fail,{review=false}={}){
 const fields=['sourceBindingId','sourceBindingSha256','sourceReviewSha256'];
 if(!review&&fields.every(k=>body?.[k]===undefined))return;
 if(!body||typeof body.sourceBindingId!=='string'||!uuid.test(body.sourceBindingId)||typeof body.sourceBindingSha256!=='string'||!sha.test(body.sourceBindingSha256)||!Number.isSafeInteger(body.claimVersion)||body.claimVersion<1||body.claimVersion>2147483647||body.approvalId!==undefined||(!review&&(typeof body.sourceReviewSha256!=='string'||!sha.test(body.sourceReviewSha256))))throw fail(400,'A complete source binding review and Claim version are required.');
}
// Uses the caller's authorized transaction. Never opens another pool/transaction.
export async function renderClaimSourceTemplate({db,actor,draft,claim,context,input,privateStorageAdapter,signal,fail}){
 const row=(await db.query('SELECT * FROM app_load_template_binding($1,$2,$3,$4,$5,$6)',[actor.membershipId,actor.role,draft.id,draft.version,input.sourceBindingId,input.sourceBindingSha256])).rows[0];
 if(row?.state!=='eligible')throw fail(row?.state==='not_found'?404:row?.state==='stale'?412:409,'The reviewed source template is no longer available.');
 const mappedFields=resolveDocumentFieldMappings(row.binding.fieldMappings,context);
 if(mappedFields.some(v=>!v.value.trim()))throw fail(422,'One or more mapped fields are unavailable to this role.');
 const sourceReviewSha256=createHash('sha256').update(JSON.stringify({claimId:claim.id,claimVersion:claim.version,draftId:draft.id,templateVersion:draft.version,sourceBindingId:row.binding.id,sourceBindingSha256:row.binding.bindingSha256,mappedFields})).digest('hex');
 if(input.sourceReviewSha256!==undefined&&sourceReviewSha256!==input.sourceReviewSha256)throw fail(412,'Source template values changed; review before generating a document.');
 let bytes;
 try{
  try{bytes=await readPrivateStorageObjectVerified({adapter:privateStorageAdapter,storageKey:row.storage_key,expectedSha256:row.binding.reference.sha256,expectedSize:row.byte_size});}catch{throw fail(409,'The reviewed source bytes are unavailable.');}
  let artifact;try{artifact=await runPdfTemplateFormOperation('fill',{bytes,source:row.inventory.source,mappings:row.binding.fieldMappings,context},{signal});}catch(error){throw fail(error?.code==='PDF_TEMPLATE_BUSY'?503:error?.code==='PDF_TEMPLATE_ABORTED'?409:422,'The source PDF could not be rendered with the reviewed values.');}
  // Recheck private bytes after rendering. A changed source never publishes output.
  try{const after=await readPrivateStorageObjectVerified({adapter:privateStorageAdapter,storageKey:row.storage_key,expectedSha256:row.binding.reference.sha256,expectedSize:row.byte_size});after.fill(0);}catch{artifact.bytes.fill(0);throw fail(409,'The reviewed source bytes changed during rendering.');}
  return{artifact,binding:row.binding,review:{claimId:claim.id,claimVersion:claim.version,draftId:draft.id,templateVersion:draft.version,sourceBindingId:row.binding.id,sourceBindingSha256:row.binding.bindingSha256,sourceReviewSha256,rendererProfile:row.binding.reference.rendererProfile,sourceVersion:row.binding.reference.sourceVersion,sourceSha256:row.binding.reference.sha256,inventorySha256:row.binding.reference.inventorySha256,mappedFields,pages:artifact.pages,byteSize:artifact.bytes.length}};
 }finally{bytes?.fill(0);}
}
