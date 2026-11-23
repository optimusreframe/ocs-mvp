import {randomUUID,createHash} from 'node:crypto';
const uuid=/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
export const mitigationRequestWriteKind=operation=>operation==='mitigation-request.update'?'update':null;
export function mitigationRequestWriteReference({kind,claimId,requestId,version=null},fail){
 if(kind!=='update'||!uuid.test(claimId??'')||!uuid.test(requestId??'')||!(Number.isSafeInteger(version)&&version>0&&version<=2147483647))throw fail(400,'A valid original request reference is required.');
 return {kind,claimId:claimId.toLowerCase(),requestId:requestId.toLowerCase(),version};
}
export async function readMitigationRequestWriteIntent(db,actor,kind,keyHash){return(await db.query('SELECT id,owner_membership_id AS "ownerMembershipId",claim_id AS "claimId",request_id AS "requestId",expected_version AS version,state,request_hash AS "requestHash" FROM mitigation_request_write_intents WHERE agency_id=$1 AND actor_id=$2 AND kind=$3 AND key_hash=$4',[actor.agencyId,actor.id,kind,keyHash])).rows[0]??null;}
export function validateMitigationRequestIntentReference(intent,actor,reference,fail){
 if(intent.ownerMembershipId!==actor.membershipId||intent.claimId!==reference.claimId||intent.requestId!==reference.requestId)throw fail(404,'Request intent not found.');
 if(intent.version!==reference.version)throw fail(409,'The original request version changed.');
}
export async function sealMitigationRequestWriteIntent(db,actor,{kind,keyHash,claimId,requestId,version=null,state,requestHash=null}){const id=randomUUID();await db.query('INSERT INTO mitigation_request_write_intents(id,agency_id,actor_id,owner_membership_id,kind,key_hash,claim_id,request_id,expected_version,state,request_hash)VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11)',[id,actor.agencyId,actor.id,actor.membershipId,kind,keyHash,claimId,requestId,version,state,requestHash]);return id;}
export function createMitigationRequestWriteIntentResolver({tx,authorize,audit,fail}){
 return async(request,input,cancel=false)=>{
  const reference=mitigationRequestWriteReference({...input,claimId:request.params.claimId},fail),{kind,claimId,requestId,version}=reference,key=request.headers['idempotency-key'];
  if(typeof key!=='string'||key.length<16||key.length>128)throw fail(400,'An original Idempotency-Key is required.');
  const keyHash=createHash('sha256').update(key).digest('hex'),operation='mitigation-request.'+kind;
  return tx(request,async db=>{
   await db.query('SELECT pg_advisory_xact_lock(hashtextextended($1,0))',[`${request.actor.agencyId}:${request.actor.id}:${operation}:${keyHash}`]);
   await authorize(db,request,reference);
   const intent=await readMitigationRequestWriteIntent(db,request.actor,kind,keyHash),outcome=state=>({...reference,state});
   if(intent){validateMitigationRequestIntentReference(intent,request.actor,reference,fail);return outcome(intent.state);}
   const prior=(await db.query("SELECT response_body->>'id' AS request_id FROM idempotency_records WHERE agency_id=$1 AND actor_id=$2 AND operation=$3 AND idempotency_key=ANY($4::text[]) ORDER BY(idempotency_key=$5) DESC LIMIT 1",[request.actor.agencyId,request.actor.id,operation,[keyHash,key],keyHash])).rows[0];
   if(prior){if(prior.request_id?.toLowerCase()!==requestId)throw fail(404,'Request intent not found.');if(cancel)throw fail(409,'The exact original legacy request command must be replayed before recovery.');return outcome('legacy');}
   if(!cancel)return outcome('unknown');
   const id=await sealMitigationRequestWriteIntent(db,request.actor,{...reference,keyHash,state:'cancelled'});await audit(db,request,'mitigation_request.command_fenced','mitigation_request_write_intent',id);return outcome('cancelled');
  });
 };
}
export function mitigationRequestWriteSchemas(object,uuid){
 const fields={kind:{type:'string',const:'update'},requestId:uuid,version:{type:'integer',minimum:1,maximum:2147483647}};
 return {input:object(fields,['kind','requestId','version']),query:object({...fields,version:{type:'integer',minimum:1,maximum:2147483647}},['kind','requestId','version']),headers:{type:'object',properties:{'idempotency-key':{type:'string',minLength:16,maxLength:128}},required:['idempotency-key']},response:object({...fields,claimId:uuid,state:{type:'string',enum:['unknown','legacy','committed','cancelled']}},['kind','claimId','requestId','version','state'])};
}
