import {randomUUID,createHash} from 'node:crypto';
const configurations=Object.freeze({
 mitigationPartner:{table:'mitigation_partner_write_intents',prefix:'agency.mitigation-partner',capability:'agency.access.manage',role:'agency_admin',event:'agency.mitigation_partner.command_fenced',object:'mitigation_partner_write_intent'},
 agencyProfile:{table:'agency_profile_write_intents',capability:'agency.access.manage',role:'agency_admin',legacyRecordFromAgency:true,event:'agency.company_profile.write_intent_cancelled',object:'agency_profile_write_intent',operations:Object.freeze({update:'agency.company-profile.update'})},
 carrier:{table:'carrier_write_intents',prefix:'agency.carrier',capability:'clients.write',readCapability:'clients.read',event:'agency.carrier.command_fenced',object:'carrier_write_intent',label:'carrier'},
 automationRule:{table:'automation_rule_write_intents',capability:'automations.manage',event:'agency.automation_rule.command_fenced',object:'automation_rule_write_intent',operations:Object.freeze({create:'agency.automation-rule.create',update:'agency.automation-rule.update',rollback:'agency.automation-rule.rollback'})},
 customFieldBackfill:{table:'custom_field_backfill_write_intents',capability:'agency.access.manage',event:'agency.custom_field.backfill.command_fenced',object:'custom_field_backfill_write_intent',operations:Object.freeze({create:'agency.custom-field.backfill.create',submit:'agency.custom-field.backfill.submit',decide:'agency.custom-field.backfill.decide',cancel:'agency.custom-field.backfill.cancel'})},
 customFieldDefinition:{table:'custom_field_definition_write_intents',prefix:'agency.custom-field',capability:'agency.access.manage',event:'agency.custom_field.write_intent_cancelled',object:'custom_field_definition_write_intent',label:'custom field definition'},
 workflow:{table:'workflow_draft_write_intents',prefix:'agency.workflow-draft',capability:'workflows.manage',event:'agency.workflow_draft.write_intent_cancelled',object:'workflow_draft_write_intent',label:'workflow draft'},
 template:{table:'document_template_draft_write_intents',prefix:'agency.document-template-draft',capability:'documents.templates.manage',event:'agency.document_template_draft.write_intent_cancelled',object:'document_template_draft_write_intent',label:'document template draft'}
});
// Only these reviewed static configurations can supply SQL identifiers.
export function createAgencyDraftWriteIntentEngine(family){
 if(!Object.hasOwn(configurations,family))throw TypeError('Unreviewed agency draft intent family.');
 const config=configurations[family],operations=config.operations??Object.freeze({create:config.prefix+'.create',update:config.prefix+'.update'});
const kindForOperation=operation=>Object.keys(operations).find(kind=>operations[kind]===operation)??null;
async function read(db,actor,kind,keyHash){return(await db.query(`SELECT id,target_id AS "targetId",expected_version AS version,state,request_hash AS "requestHash",record_id AS "recordId" FROM ${config.table} WHERE agency_id=$1 AND actor_id=$2 AND kind=$3 AND key_hash=$4`,[actor.agencyId,actor.id,kind,keyHash])).rows[0]??null}
async function seal(db,actor,{kind,keyHash,targetId=null,version=null,state,requestHash=null,recordId=null}){const id=randomUUID();await db.query(`INSERT INTO ${config.table}(id,agency_id,actor_id,kind,key_hash,target_id,expected_version,state,request_hash,record_id) VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)`,[id,actor.agencyId,actor.id,kind,keyHash,targetId,version,state,requestHash,recordId]);return id}
function createResolver({tx,lockCurrentAgencyCapability,validateAgencyDraftReplay,audit,fail}){
 async function resolve(request,{kind,targetId=null,version=null},cancel=false){
  const operation=Object.hasOwn(operations,kind)?operations[kind]:null,key=request.headers['idempotency-key'];
  if(!operation||typeof key!=='string'||key.length<16||key.length>128||(kind==='create'?targetId!==null||version!==null:typeof targetId!=='string'||!Number.isSafeInteger(version)||version<1))throw fail(400,'A valid agency draft intent is required.');
  if(config.role&&request.actor.role!==config.role)throw fail(403,'Current agency administration access is required.');
  const keyHash=createHash('sha256').update(key).digest('hex');return tx(request,async db=>{
   await db.query('SELECT pg_advisory_xact_lock(hashtextextended($1,0))',[`${request.actor.agencyId}:${request.actor.id}:${operation}:${keyHash}`]);
   const required=config.readCapability?[config.readCapability,...(cancel?[config.capability]:[])]:[config.capability];
   for(const capability of required)if(!await lockCurrentAgencyCapability(db,request.actor,capability))throw fail(403,'Agency draft management access changed; refresh and retry.');
   if(targetId)await validateAgencyDraftReplay(db,request,operation,{id:targetId});
   const intent=await read(db,request.actor,kind,keyHash),outcome=(state,recordId=null)=>({kind,targetId,version,state,recordId});
   if(intent){if(intent.targetId!==targetId)throw fail(404,'Agency draft intent not found.');if(intent.version!==version)throw fail(409,'Agency draft intent version changed.');if(intent.state==='cancelled')return outcome('cancelled');await validateAgencyDraftReplay(db,request,operation,{id:intent.recordId});return outcome('committed',intent.recordId)}
   const prior=(await db.query(`SELECT response_body->>'id' AS id FROM idempotency_records WHERE agency_id=$1 AND actor_id=$2 AND operation=$3 AND idempotency_key=ANY($4::text[]) ORDER BY(idempotency_key=$5) DESC LIMIT 1`,[request.actor.agencyId,request.actor.id,operation,[keyHash,key],keyHash])).rows[0];
   if(prior){const recordId=config.legacyRecordFromAgency?request.actor.agencyId:prior.id;if(targetId&&recordId!==targetId)throw fail(404,'Agency draft intent not found.');await validateAgencyDraftReplay(db,request,operation,{...prior,id:recordId});if(cancel)throw fail(409,'Replay the exact original legacy agency draft command before resolving this intent.');return outcome('legacy')}
   if(!cancel)return outcome('unknown');const id=await seal(db,request.actor,{kind,keyHash,targetId,version,state:'cancelled'});await audit(db,request,config.event,config.object,id);return outcome('cancelled');
  });
 }
 return resolve;
}
 return Object.freeze({kindForOperation,read,seal,createResolver});
}
export function agencyDraftWriteSchemas(object,uuid,{kinds=['create','update']}={}){
 const fields={kind:{type:'string',enum:kinds},targetId:{anyOf:[uuid,{type:'null'}]},version:{anyOf:[{type:'integer',minimum:1,maximum:2147483647},{type:'null'}]}};
 const input=object(fields,['kind']),response=object({...fields,state:{type:'string',enum:['unknown','legacy','committed','cancelled']},recordId:{anyOf:[uuid,{type:'null'}]}},['kind','targetId','version','state','recordId']);
 const headers={type:'object',properties:{'idempotency-key':{type:'string',minLength:16,maxLength:128}},required:['idempotency-key']};
 return {input,query:{...input,properties:{...fields,targetId:uuid,version:{type:'integer',minimum:1,maximum:2147483647}}},response,headers};
}
