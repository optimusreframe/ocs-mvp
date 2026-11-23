import {createHash,randomUUID} from 'node:crypto';

export const mitigationRequestCreationOperation='mitigation-request.create';
export async function readMitigationRequestCreationIntent(db,actor,keyHash){
 return (await db.query('SELECT id,partner_id AS "partnerId",claim_id AS "claimId",request_id AS "requestId",state,request_hash AS "requestHash" FROM mitigation_request_creation_intents WHERE agency_id=$1 AND actor_id=$2 AND key_hash=$3',[actor.agencyId,actor.id,keyHash])).rows[0]??null;
}
export function validateMitigationRequestCreationReference(intent,request,fail){
 if(intent.partnerId!==request.mitigationIdentity.partnerId.toLowerCase()||intent.claimId!==request.params.claimId.toLowerCase())throw fail(404,'Request creation intent not found.');
}
export async function sealMitigationRequestCreationIntent(db,request,{keyHash,state,requestHash=null,requestId=null}){
 const id=randomUUID();await db.query('INSERT INTO mitigation_request_creation_intents(id,agency_id,actor_id,partner_id,key_hash,claim_id,request_id,state,request_hash)VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9)',[id,request.actor.agencyId,request.actor.id,request.mitigationIdentity.partnerId,keyHash,request.params.claimId,requestId,state,requestHash]);return id;
}
export function mitigationRequestCreationSchemas(object,uuid){
 return {headers:{type:'object',properties:{'idempotency-key':{type:'string',minLength:16,maxLength:128}},required:['idempotency-key']},query:object({},[]),input:object({},[]),response:{oneOf:[object({claimId:uuid,state:{type:'string',enum:['unknown','legacy','cancelled']}},['claimId','state']),object({claimId:uuid,state:{type:'string',const:'committed'},requestId:uuid},['claimId','state','requestId'])]}};
}
export function createMitigationRequestCreationResolver({tx,authorize,readCurrent,audit,fail}){
 return async(request,cancel=false)=>{
  const key=request.headers['idempotency-key'];if(typeof key!=='string'||key.length<16||key.length>128)throw fail(400,'An original Idempotency-Key is required.');
  const keyHash=createHash('sha256').update(key).digest('hex'),claimId=request.params.claimId.toLowerCase();
  return tx(request,async db=>{
   await db.query('SELECT pg_advisory_xact_lock(hashtextextended($1,0))',[`${request.actor.agencyId}:${request.actor.id}:${mitigationRequestCreationOperation}:${keyHash}`]);
   await authorize(db,request);
   const intent=await readMitigationRequestCreationIntent(db,request.actor,keyHash);
   if(intent){validateMitigationRequestCreationReference(intent,request,fail);if(intent.state==='committed')await readCurrent(db,request,{id:intent.requestId});return {claimId,state:intent.state,...(intent.state==='committed'?{requestId:intent.requestId}:{})};}
   const prior=(await db.query("SELECT response_body->>'id' AS id FROM idempotency_records WHERE agency_id=$1 AND actor_id=$2 AND operation=$3 AND idempotency_key=ANY($4::text[]) ORDER BY(idempotency_key=$5) DESC LIMIT 1",[request.actor.agencyId,request.actor.id,mitigationRequestCreationOperation,[keyHash,key],keyHash])).rows[0];
   if(prior){await readCurrent(db,request,prior);if(cancel)throw fail(409,'The exact original legacy request command must be replayed before recovery.');return {claimId,state:'legacy'};}
   if(!cancel)return {claimId,state:'unknown'};
   const id=await sealMitigationRequestCreationIntent(db,request,{keyHash,state:'cancelled'});await audit(db,request,'mitigation_request.creation_fenced','mitigation_request_creation_intent',id);return {claimId,state:'cancelled'};
  });
 };
}
