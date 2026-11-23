import {randomUUID,createHash} from 'node:crypto';
const uuid=/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
export const mitigationShareWriteKind=operation=>operation==='mitigation-share.create'?'create':operation==='mitigation-share.update'?'update':null;
export function mitigationShareWriteReference({kind,claimId,partnerId,version=null},fail){
 if(!['create','update'].includes(kind)||!uuid.test(claimId??'')||!uuid.test(partnerId??'')||!(kind==='create'?version===null:Number.isSafeInteger(version)&&version>0&&version<=2147483647))throw fail(400,'A valid original share reference is required.');
 return {kind,claimId:claimId.toLowerCase(),partnerId:partnerId.toLowerCase(),version};
}
export async function readMitigationShareWriteIntent(db,actor,kind,keyHash){return(await db.query('SELECT id,owner_membership_id AS "ownerMembershipId",claim_id AS "claimId",partner_id AS "partnerId",expected_version AS version,state,request_hash AS "requestHash" FROM mitigation_share_write_intents WHERE agency_id=$1 AND actor_id=$2 AND kind=$3 AND key_hash=$4',[actor.agencyId,actor.id,kind,keyHash])).rows[0]??null;}
export function validateMitigationShareIntentReference(intent,actor,reference,fail){
 if(intent.ownerMembershipId!==actor.membershipId||intent.claimId!==reference.claimId||intent.partnerId!==reference.partnerId)throw fail(404,'Share intent not found.');
 if(intent.version!==reference.version)throw fail(409,'The original share version changed.');
}
export async function sealMitigationShareWriteIntent(db,actor,{kind,keyHash,claimId,partnerId,version=null,state,requestHash=null}){const id=randomUUID();await db.query('INSERT INTO mitigation_share_write_intents(id,agency_id,actor_id,owner_membership_id,kind,key_hash,claim_id,partner_id,expected_version,state,request_hash)VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11)',[id,actor.agencyId,actor.id,actor.membershipId,kind,keyHash,claimId,partnerId,version,state,requestHash]);return id;}
export function createMitigationShareWriteIntentResolver({tx,authorize,validateReplay,audit,fail}){
 return async(request,input,cancel=false)=>{
  const reference=mitigationShareWriteReference({...input,claimId:request.params.claimId},fail),{kind,claimId,partnerId,version}=reference,key=request.headers['idempotency-key'];
  if(typeof key!=='string'||key.length<16||key.length>128)throw fail(400,'An original Idempotency-Key is required.');
  const keyHash=createHash('sha256').update(key).digest('hex'),operation='mitigation-share.'+kind;
  return tx(request,async db=>{
   await db.query('SELECT pg_advisory_xact_lock(hashtextextended($1,0))',[`${request.actor.agencyId}:${request.actor.id}:${operation}:${keyHash}`]);
   await authorize(db,request,reference);
   if(kind==='update')await validateReplay(db,request,{partnerId});
   const intent=await readMitigationShareWriteIntent(db,request.actor,kind,keyHash),outcome=state=>({...reference,state});
   if(intent){validateMitigationShareIntentReference(intent,request.actor,reference,fail);if(intent.state==='committed')await validateReplay(db,request,{partnerId});return outcome(intent.state);}
   const prior=(await db.query("SELECT response_body->>'partnerId' AS partner_id FROM idempotency_records WHERE agency_id=$1 AND actor_id=$2 AND operation=$3 AND idempotency_key=ANY($4::text[]) ORDER BY(idempotency_key=$5) DESC LIMIT 1",[request.actor.agencyId,request.actor.id,operation,[keyHash,key],keyHash])).rows[0];
   if(prior){if(prior.partner_id?.toLowerCase()!==partnerId)throw fail(404,'Share intent not found.');await validateReplay(db,request,{partnerId});if(cancel)throw fail(409,'The exact original legacy share command must be replayed before recovery.');return outcome('legacy');}
   if(!cancel)return outcome('unknown');
   const id=await sealMitigationShareWriteIntent(db,request.actor,{...reference,keyHash,state:'cancelled'});await audit(db,request,'mitigation_share.command_fenced','mitigation_share_write_intent',id);return outcome('cancelled');
  });
 };
}
export function mitigationShareWriteSchemas(object,uuid){
 const fields={kind:{type:'string',enum:['create','update']},partnerId:uuid,version:{anyOf:[{type:'integer',minimum:1,maximum:2147483647},{type:'null'}]}};
 return {input:object(fields,['kind','partnerId']),query:object({...fields,version:{type:'integer',minimum:1,maximum:2147483647}},['kind','partnerId']),headers:{type:'object',properties:{'idempotency-key':{type:'string',minLength:16,maxLength:128}},required:['idempotency-key']},response:object({...fields,claimId:uuid,state:{type:'string',enum:['unknown','legacy','committed','cancelled']}},['kind','claimId','partnerId','version','state'])};
}
