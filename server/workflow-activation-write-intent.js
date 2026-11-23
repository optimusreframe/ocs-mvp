import {createHash,randomUUID} from 'node:crypto';
import {parseIfMatchVersion} from './etag.js';
const operations={publish:'agency.workflow-draft.publish',rollback:'agency.workflow-version.rollback'};
export const workflowActivationWriteKind=operation=>Object.keys(operations).find(k=>operations[k]===operation)??null;
export function workflowActivationRequestRefs(request,kind){return{kind,targetId:kind==='publish'?request.params.draftId:request.params.workflowId,version:parseIfMatchVersion(request.headers['if-match']),targetVersion:kind==='rollback'?request.body.targetVersion:null}}
export const workflowActivationSnapshot=(kind,refs,intent)=>kind==='publish'?{draft:{id:refs.targetId},workflow:{id:intent.workflowId,version:intent.workflowVersion}}:{workflow:{id:intent.workflowId,version:intent.workflowVersion},restoredFromVersion:refs.targetVersion};
export async function readWorkflowActivationIntent(db,actor,kind,keyHash){return(await db.query('SELECT target_id AS "targetId",expected_version AS version,target_version AS "targetVersion",state,request_hash AS "requestHash",workflow_id AS "workflowId",workflow_version AS "workflowVersion" FROM workflow_activation_write_intents WHERE agency_id=$1 AND actor_id=$2 AND kind=$3 AND key_hash=$4',[actor.agencyId,actor.id,kind,keyHash])).rows[0]??null}
export async function sealWorkflowActivationIntent(db,actor,{kind,targetId,version,targetVersion=null,keyHash,state,requestHash=null,workflowId=null,workflowVersion=null}){const id=randomUUID();await db.query('INSERT INTO workflow_activation_write_intents(id,agency_id,actor_id,kind,key_hash,target_id,expected_version,target_version,state,request_hash,workflow_id,workflow_version) VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12)',[id,actor.agencyId,actor.id,kind,keyHash,targetId,version,targetVersion,state,requestHash,workflowId,workflowVersion]);return id}
export function createWorkflowActivationResolver({tx,lockAuthority,validatePublicationReplay,validateRollbackReplay,audit,fail}){
 return async(request,kind,input,cancel=false)=>{
  const {targetId,version,targetVersion=null}=input,key=request.headers['idempotency-key'],operation=operations[kind];
  if(!operation||typeof key!=='string'||key.length<16||key.length>128||typeof targetId!=='string'||!Number.isSafeInteger(version)||version<1||(kind==='publish'?targetVersion!==null:!Number.isSafeInteger(targetVersion)||targetVersion<1||targetVersion>=version))throw fail(400,'Valid original workflow activation references are required.');
  const refs={kind,targetId,version,targetVersion},keyHash=createHash('sha256').update(key).digest('hex');
  return tx(request,async db=>{
   await db.query('SELECT pg_advisory_xact_lock(hashtextextended($1,0))',[`${request.actor.agencyId}:${request.actor.id}:${operation}:${keyHash}`]);
   await lockAuthority(db,request,refs,false);
   const intent=await readWorkflowActivationIntent(db,request.actor,kind,keyHash),outcome=(state,workflowId=null,workflowVersion=null)=>({...refs,state,workflowId,workflowVersion});
   if(intent){if(intent.targetId!==targetId)throw fail(404,'Workflow activation intent not found.');if(intent.version!==version||intent.targetVersion!==targetVersion)throw fail(409,'Workflow activation references changed.');if(intent.state==='cancelled')return outcome('cancelled');const snapshot=workflowActivationSnapshot(kind,refs,intent);await(kind==='publish'?validatePublicationReplay(db,request,snapshot):validateRollbackReplay(db,request,snapshot));return outcome('committed',intent.workflowId,intent.workflowVersion)}
   const prior=(await db.query('SELECT response_body AS body FROM idempotency_records WHERE agency_id=$1 AND actor_id=$2 AND operation=$3 AND idempotency_key=ANY($4::text[]) ORDER BY(idempotency_key=$5) DESC LIMIT 1',[request.actor.agencyId,request.actor.id,operation,[keyHash,key],keyHash])).rows[0];
   if(prior){const body=prior.body;if(kind==='publish'?body?.draft?.id!==targetId:body?.workflow?.id!==targetId||body?.restoredFromVersion!==targetVersion)throw fail(404,'Workflow activation intent not found.');await(kind==='publish'?validatePublicationReplay(db,request,body):validateRollbackReplay(db,request,body));if(cancel)throw fail(409,'Replay the exact original legacy activation command before resolving this intent.');return outcome('legacy')}
   if(!cancel)return outcome('unknown');const id=await sealWorkflowActivationIntent(db,request.actor,{...refs,keyHash,state:'cancelled'});await audit(db,request,'agency.workflow.activation_intent_cancelled','workflow_activation_write_intent',id);return outcome('cancelled');
  });
 };
}
export function workflowActivationSchemas(object,uuid){
 const version={type:'integer',minimum:1,maximum:2147483647},base={targetId:uuid,version},nullable=schema=>({anyOf:[schema,{type:'null'}]});
 return {publish:object(base,['targetId','version']),rollback:object({...base,targetVersion:version},['targetId','version','targetVersion']),headers:{type:'object',properties:{'idempotency-key':{type:'string',minLength:16,maxLength:128}},required:['idempotency-key']},response:object({kind:{type:'string',enum:['publish','rollback']},...base,targetVersion:nullable(version),state:{type:'string',enum:['unknown','legacy','committed','cancelled']},workflowId:nullable(uuid),workflowVersion:nullable(version)},['kind','targetId','version','targetVersion','state','workflowId','workflowVersion'])};
}
