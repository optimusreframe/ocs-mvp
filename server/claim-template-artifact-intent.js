import{randomUUID,createHash}from'node:crypto';
export const claimTemplateArtifactOperation='document.template_artifact.generate';
export async function readClaimTemplateArtifactFence(db,actor,keyHash){return(await db.query('SELECT claim_id AS "claimId",template_id AS "draftId",expected_template_version AS "templateVersion",expected_claim_version AS "claimVersion" FROM claim_template_artifact_cancellations WHERE agency_id=$1 AND actor_id=$2 AND key_hash=$3',[actor.agencyId,actor.id,keyHash])).rows[0]??null}
export function assertClaimTemplateArtifactReferences(fact,ref,fail){
 if(fact.claimId!==ref.claimId||fact.draftId!==ref.draftId)throw fail(404,'Claim template creation intent not found.');
 if(fact.templateVersion!==ref.templateVersion||fact.claimVersion!==ref.claimVersion)throw fail(409,'Claim template creation intent versions changed.');
}
export function createClaimTemplateArtifactIntentResolver({tx,lockCapabilities,lockClaimScope,validateDocument,audit,fail}){
 return async(request,input,cancel=false)=>{
  const key=request.headers['idempotency-key'],ref={claimId:request.params.claimId,draftId:request.params.draftId,templateVersion:input.templateVersion,claimVersion:input.claimVersion??null};
  if(typeof key!=='string'||key.length<16||key.length>128)throw fail(400,'A valid Idempotency-Key header is required.');
  const keyHash=createHash('sha256').update(key).digest('hex');
  return tx(request,async db=>{
   await db.query('SELECT pg_advisory_xact_lock(hashtextextended($1,0))',[`${request.actor.agencyId}:${request.actor.id}:${claimTemplateArtifactOperation}:${keyHash}`]);
   if(!await lockCapabilities(db,request.actor,['claims.read','documents.read','documents.write','documents.templates.manage']))throw fail(403,'Claim template recovery access changed; refresh and retry.');
   if(!await lockClaimScope(db,request.actor,ref.claimId))throw fail(404,'Claim not found.');
   const outcome=(state,documentId=null)=>({...ref,state,documentId});
   const validateSource=async(id,allowUnavailable=false)=>{const doc=await validateDocument(db,request,{id},{allowUnavailable});if(doc===null&&allowUnavailable)return null;if(doc.documentType!=='generated_template'||doc.templateSource?.draftId!==ref.draftId)throw fail(404,'Generated Claim document not found.');if(doc.templateSource.version!==ref.templateVersion||(ref.claimVersion!==null&&doc.templateSource.claimVersion!==ref.claimVersion))throw fail(409,'Claim template creation intent versions changed.');return doc};
   const receipt=(await db.query('SELECT claim_id AS "claimId",template_id AS "draftId",expected_template_version AS "templateVersion",expected_claim_version AS "claimVersion",document_id AS id FROM claim_template_artifact_receipts WHERE agency_id=$1 AND actor_id=$2 AND key_hash=$3',[request.actor.agencyId,request.actor.id,keyHash])).rows[0];
   if(receipt){assertClaimTemplateArtifactReferences(receipt,ref,fail);const document=await validateSource(receipt.id,true);return document===null?outcome('committed_unavailable'):outcome('committed',receipt.id)}
   const fence=await readClaimTemplateArtifactFence(db,request.actor,keyHash);
   if(fence){assertClaimTemplateArtifactReferences(fence,ref,fail);return outcome('cancelled')}
   const prior=(await db.query(`SELECT response_body->>'id' AS id FROM idempotency_records WHERE agency_id=$1 AND actor_id=$2 AND operation=$3 AND idempotency_key=ANY($4::text[]) ORDER BY(idempotency_key=$5) DESC LIMIT 1`,[request.actor.agencyId,request.actor.id,claimTemplateArtifactOperation,[keyHash,key],keyHash])).rows[0];
   if(prior){await validateSource(prior.id);if(cancel)throw fail(409,'Replay the exact original legacy Claim template command before resolving this intent.');return outcome('legacy')}
   if(!(await db.query('SELECT id FROM agency_document_template_drafts WHERE agency_id=$1 AND id=$2 FOR SHARE',[request.actor.agencyId,ref.draftId])).rowCount)throw fail(404,'Document template not found.');
   if(!cancel)return outcome('unknown');
   const id=randomUUID();await db.query('INSERT INTO claim_template_artifact_cancellations(id,agency_id,actor_id,key_hash,claim_id,template_id,expected_template_version,expected_claim_version) VALUES($1,$2,$3,$4,$5,$6,$7,$8)',[id,request.actor.agencyId,request.actor.id,keyHash,ref.claimId,ref.draftId,ref.templateVersion,ref.claimVersion]);
   await audit(db,request,'document.template_artifact.creation_intent_cancelled','claim_template_artifact_intent',id,{});return outcome('cancelled');
  });
 };
}
export function assertClaimTemplateArtifactIntentInput(input,fail){
 const positive=v=>Number.isSafeInteger(v)&&v>0&&v<=2147483647;
 if(!input||typeof input!=='object'||Array.isArray(input)||!positive(input.templateVersion)||(input.claimVersion!==undefined&&input.claimVersion!==null&&!positive(input.claimVersion)))throw fail(400,'Valid template and optional Claim versions are required.');
}
export function claimTemplateArtifactIntentSchemas(object,uuid){
 const version={type:'integer',minimum:1,maximum:2147483647},fields={templateVersion:version,claimVersion:{type:['integer','null'],minimum:1,maximum:2147483647}};
 return{params:object({claimId:uuid,draftId:uuid},['claimId','draftId']),input:object(fields,['templateVersion']),query:object({templateVersion:version,claimVersion:version},['templateVersion']),headers:{type:'object',properties:{'idempotency-key':{type:'string',minLength:16,maxLength:128}},required:['idempotency-key']},response:object({claimId:uuid,draftId:uuid,...fields,state:{type:'string',enum:['unknown','legacy','committed','committed_unavailable','cancelled']},documentId:{anyOf:[uuid,{type:'null'}]}},['claimId','draftId','templateVersion','claimVersion','state','documentId'])};
}
