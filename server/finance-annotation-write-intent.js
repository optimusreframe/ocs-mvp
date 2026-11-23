import {randomUUID,createHash} from 'node:crypto';
const uuid=/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
export function financeAnnotationSourcePrecondition(value,fail){if(value===undefined)return undefined;let version;try{if(typeof value!=='string'||value.length<1||value.length>1080)throw Error();version=decodeURIComponent(value);}catch{throw fail(400,'The reviewed financial source version is invalid.');}if(version.length<1||version.length>120)throw fail(400,'The reviewed financial source version is invalid.');return version;}
export function financeAnnotationIdentityPrecondition(value,fail){if(value===undefined)return undefined;if(value==='*')return '*';if(typeof value!=='string'||!uuid.test(value))throw fail(400,'The reviewed financial annotation identity is invalid.');return value.toLowerCase();}
export function assertFinanceAnnotationIdentity(id,reviewed,expected,fail){if(reviewed===undefined){if(expected>0)throw fail(400,'A reviewed annotation identity is required for a new change.');return;}if((reviewed==='*')!==(expected===0))throw fail(400,'The reviewed annotation identity and version disagree.');if((id??null)!==(reviewed==='*'?null:reviewed))throw fail(412,'The reviewed financial annotation identity changed; refresh before editing.');}
export const financeAnnotationDeletedId=Symbol('financeAnnotationDeletedId');
export const financeAnnotationWriteKind=operation=>operation==='finance.annotation.upsert'?'upsert':operation==='finance.annotation.delete'?'delete':null;
export function financeAnnotationWriteReference({kind,sourceRowId,sourceVersion,annotationVersion},fail){
 if(!['upsert','delete'].includes(kind)||!uuid.test(sourceRowId??'')||typeof sourceVersion!=='string'||sourceVersion.length<1||sourceVersion.length>120||!Number.isSafeInteger(annotationVersion)||annotationVersion<(kind==='delete'?1:0)||annotationVersion>2147483647)throw fail(400,'A valid original financial annotation reference is required.');
 return{kind,sourceRowId:sourceRowId.toLowerCase(),sourceVersion,annotationVersion};
}
export async function readFinanceAnnotationWriteIntent(db,actor,kind,keyHash){return(await db.query('SELECT id,owner_membership_id AS "ownerMembershipId",source_row_id AS "sourceRowId",source_version AS "sourceVersion",expected_annotation_version AS "annotationVersion",annotation_id AS "annotationId",response_status AS "responseStatus",state,request_hash AS "requestHash" FROM finance_annotation_write_intents WHERE agency_id=$1 AND actor_id=$2 AND kind=$3 AND key_hash=$4',[actor.agencyId,actor.id,kind,keyHash])).rows[0]??null;}
export function validateFinanceAnnotationIntentReference(intent,actor,reference,fail){
 if(intent.ownerMembershipId!==actor.membershipId||intent.sourceRowId!==reference.sourceRowId)throw fail(404,'Financial annotation intent not found.');
 if(intent.sourceVersion!==reference.sourceVersion||intent.annotationVersion!==reference.annotationVersion)throw fail(409,'The original financial annotation reference changed.');
}
export async function sealFinanceAnnotationWriteIntent(db,actor,{kind,keyHash,sourceRowId,sourceVersion,annotationVersion,state,requestHash=null,annotationId=null,responseStatus=null}){const id=randomUUID();await db.query('INSERT INTO finance_annotation_write_intents(id,agency_id,actor_id,owner_membership_id,kind,key_hash,source_row_id,source_version,expected_annotation_version,state,request_hash,annotation_id,response_status)VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13)',[id,actor.agencyId,actor.id,actor.membershipId,kind,keyHash,sourceRowId,sourceVersion,annotationVersion,state,requestHash,annotationId,responseStatus]);return id;}
export function createFinanceAnnotationWriteIntentResolver({tx,authorize,audit,fail}){
 return async(request,input,cancel=false)=>{
  const reference=financeAnnotationWriteReference({...input,kind:request.params.kind,sourceRowId:request.params.sourceRowId},fail),key=request.headers['idempotency-key'];
  if(typeof key!=='string'||key.length<16||key.length>128)throw fail(400,'An original Idempotency-Key is required.');
  const reviewed=financeAnnotationIdentityPrecondition(request.headers['if-ocs-finance-annotation-id'],fail);
  if(reviewed!==undefined&&(reviewed==='*')!==(reference.annotationVersion===0))throw fail(400,'The reviewed annotation identity and version disagree.');
  const keyHash=createHash('sha256').update(key).digest('hex'),operation='finance.annotation.'+reference.kind;
  return tx(request,async db=>{
   await db.query('SELECT pg_advisory_xact_lock(hashtextextended($1,0))',[`${request.actor.agencyId}:${request.actor.id}:${operation}:${keyHash}`]);
   await authorize(db,request,reference);
   const intent=await readFinanceAnnotationWriteIntent(db,request.actor,reference.kind,keyHash),outcome=(state,annotationId=null)=>({...reference,state,annotationId:reference.kind==='delete'?null:annotationId,...(reviewed!==undefined?{reviewedAnnotationId:reviewed==='*'?null:reviewed}:{})});
   if(intent){validateFinanceAnnotationIntentReference(intent,request.actor,reference,fail);if(intent.state==='committed'&&reviewed!==undefined&&reference.annotationVersion>0&&intent.annotationId!==reviewed)throw fail(409,'The original financial annotation identity cannot be confirmed.');return outcome(intent.state,intent.annotationId);}
   // Legacy response snapshots lack durable original member/reference attestations.
   // They prohibit fencing until the exact original writer safely upgrades them.
   const prior=(await db.query('SELECT 1 FROM idempotency_records WHERE agency_id=$1 AND actor_id=$2 AND operation=$3 AND idempotency_key=ANY($4::text[]) LIMIT 1',[request.actor.agencyId,request.actor.id,operation,[keyHash,key]])).rowCount;
   if(prior){if(cancel)throw fail(409,'Replay the exact original legacy financial command before recovery.');return outcome('legacy');}
   if(!cancel)return outcome('unknown');
   const id=await sealFinanceAnnotationWriteIntent(db,request.actor,{...reference,keyHash,state:'cancelled'});await audit(db,request,'finance.annotation.command_fenced','finance_annotation_write_intent',id);return outcome('cancelled');
  });
 };
}
export function financeAnnotationWriteSchemas(object,uuid){
 const fields={sourceVersion:{type:'string',minLength:1,maxLength:120},annotationVersion:{type:'integer',minimum:0,maximum:2147483647}},required=['sourceVersion','annotationVersion'];
 return{params:object({sourceRowId:uuid,kind:{type:'string',enum:['upsert','delete']}},['sourceRowId','kind']),input:object(fields,required),headers:{type:'object',properties:{'idempotency-key':{type:'string',minLength:16,maxLength:128}},required:['idempotency-key']},response:object({...fields,kind:{type:'string',enum:['upsert','delete']},sourceRowId:uuid,state:{type:'string',enum:['unknown','legacy','committed','cancelled']},annotationId:{anyOf:[uuid,{type:'null'}]},reviewedAnnotationId:{anyOf:[uuid,{type:'null'}]}},[...required,'kind','sourceRowId','state','annotationId'])};
}
