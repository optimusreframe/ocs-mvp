import { createHash } from 'node:crypto';
import { normalizeActorContext } from '../actors.js';
import { withPooledTransaction } from '../db/pooled-transaction.js';
import { validateDocumentFieldMappings } from '../../packages/ocs-domain/src/document-templates.js';
import { assertPrivateStorageAdapter, readPrivateStorageObjectVerified } from './private-storage.js';
const uuid=/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i,sha=/^[a-f0-9]{64}$/;
const closed=(v,keys)=>v&&Object.getPrototypeOf(v)===Object.prototype&&Reflect.ownKeys(v).length===keys.length&&keys.every(k=>Object.hasOwn(Object.getOwnPropertyDescriptor(v,k)??{},'value'));
const positive=v=>Number.isSafeInteger(v)&&v>0&&v<=2147483647;
const digest=value=>createHash('sha256').update(value).digest('hex');
const immutable=value=>{if(value&&typeof value==='object'){for(const v of Object.values(value))immutable(v);Object.freeze(value);}return value;};
export class TemplateSourceBindingError extends Error{constructor(code){super(code);this.code=code;}}
const fail=code=>{throw new TemplateSourceBindingError(code);};
function reference(input){
 if(!closed(input,['draftId','templateVersion','assetId','sourceTemplateVersion','sourceVersion','sha256','rendererProfile','inspectorVersion','inventorySha256'])||!['draftId','assetId'].every(k=>typeof input[k]==='string'&&uuid.test(input[k]))||!['templateVersion','sourceTemplateVersion','sourceVersion'].every(k=>positive(input[k]))||typeof input.sha256!=='string'||typeof input.inventorySha256!=='string'||!sha.test(input.sha256)||!sha.test(input.inventorySha256)||input.rendererProfile!=='acroform-text-v1'||input.inspectorVersion!=='acroform-inspector-v1')fail('SOURCE_BINDING_INPUT');
 return{...input,draftId:input.draftId.toLowerCase(),assetId:input.assetId.toLowerCase()};
}
function mappings(input){
 if(!Array.isArray(input)||input.length>100||Reflect.ownKeys(input).length!==input.length+1)fail('SOURCE_BINDING_INPUT');
 for(let n=0;n<input.length;n++)if(!Object.hasOwn(Object.getOwnPropertyDescriptor(input,String(n))??{},'value')||!closed(input[n],['pdfField','sourceField'])||typeof input[n].pdfField!=='string'||typeof input[n].sourceField!=='string')fail('SOURCE_BINDING_INPUT');
 try{return validateDocumentFieldMappings(input);}catch{fail('SOURCE_BINDING_MAPPING');}
}
const failureStates={cancelled:'SOURCE_BINDING_CANCELLED',conflict:'SOURCE_BINDING_CONFLICT',not_found:'SOURCE_BINDING_NOT_FOUND',stale:'SOURCE_BINDING_STALE',not_clean:'SOURCE_BINDING_NOT_CLEAN',invalid_mapping:'SOURCE_BINDING_MAPPING',denied:'SOURCE_BINDING_DENIED',quota_history:'SOURCE_BINDING_QUOTA_HISTORY',quota_bindings:'SOURCE_BINDING_QUOTA_AGENCY',quota_intents_actor:'SOURCE_BINDING_INTENT_QUOTA_ACTOR',quota_intents_agency:'SOURCE_BINDING_INTENT_QUOTA_AGENCY',isolation:'SOURCE_BINDING_ISOLATION'};
function assertState(result){if(!['committed','committed_unavailable'].includes(result?.state))fail(failureStates[result?.state]??'SOURCE_BINDING_FAILED');return immutable(result);}
// Internal candidate only. Identity is server-authenticated; no API accepts a
// binding, clean scan, inventory or private storage path as a caller assertion.
export function createTemplateSourceBindingRepository({pool,privateStorageAdapter}){
 if(!pool||typeof pool.connect!=='function')throw TypeError('Template binding requires a pool.');const storage=assertPrivateStorageAdapter(privateStorageAdapter);
 async function transact(identity,operation){
  const original=normalizeActorContext(identity);if(!original)fail('SOURCE_BINDING_DENIED');const actor={...original,id:original.id.toLowerCase(),agencyId:original.agencyId.toLowerCase(),membershipId:original.membershipId.toLowerCase()};let prepared=false;
  try{return await withPooledTransaction(pool,async db=>{
   await db.query("SET LOCAL lock_timeout='5s'");await db.query("SET LOCAL statement_timeout='15s'");
   await db.query("SELECT set_config('ocs.agency_id',$1,true),set_config('ocs.actor_id',$2,true)",[actor.agencyId,actor.id]);
   if(!(await db.query('SELECT app_lock_template_source_asset_authority($1,$2) allowed',[actor.membershipId,actor.role])).rows[0]?.allowed)fail('SOURCE_BINDING_DENIED');
   const result=await operation(db,actor);prepared=true;return result;
  });}catch(error){if(error instanceof TemplateSourceBindingError)throw error;fail(prepared?'SOURCE_BINDING_COMMIT_UNCERTAIN':'SOURCE_BINDING_FAILED');}
 }
 function outcomeInput(input){if(!closed(input,['key','draftId','templateVersion'])||typeof input.key!=='string'||!uuid.test(input.key)||typeof input.draftId!=='string'||!uuid.test(input.draftId)||!positive(input.templateVersion))fail('SOURCE_BINDING_INPUT');return{keyHash:digest(input.key.toLowerCase()),draftId:input.draftId.toLowerCase(),templateVersion:input.templateVersion};}
 const outcome=async(db,actor,ref,cancel)=>{const result=(await db.query('SELECT app_template_binding_outcome($1,$2,$3,$4,$5,$6) outcome',[actor.membershipId,actor.role,ref.keyHash,ref.draftId,ref.templateVersion,cancel])).rows[0].outcome;if(!['unknown','cancelled','committed','committed_unavailable'].includes(result?.state))fail(failureStates[result?.state]??'SOURCE_BINDING_FAILED');return result};
 return Object.freeze({
  async bind(identity,input){
   if(!closed(input,['key','reference','mappings'])||typeof input.key!=='string'||!uuid.test(input.key))fail('SOURCE_BINDING_INPUT');
   const ref=reference(input.reference),map=mappings(input.mappings),nonce={keyHash:digest(input.key.toLowerCase()),draftId:ref.draftId,templateVersion:ref.templateVersion};
   return transact(identity,async(db,actor)=>{
    const prior=await outcome(db,actor,nonce,false);
    if(prior.state==='unknown'){
     const budget=(await db.query('SELECT app_check_template_binding_budget($1,$2,$3,true) state',[actor.membershipId,actor.role,ref.draftId])).rows[0]?.state;if(budget!=='eligible')fail(failureStates[budget]??'SOURCE_BINDING_FAILED');
     const parent=(await db.query('SELECT version,status FROM agency_document_template_drafts WHERE agency_id=$1 AND id=$2 FOR UPDATE',[actor.agencyId,ref.draftId])).rows[0];
     if(!parent)fail('SOURCE_BINDING_NOT_FOUND');if(parent.version!==ref.templateVersion||parent.status!=='draft')fail('SOURCE_BINDING_STALE');
     const proof=(await db.query('SELECT * FROM app_read_template_source_profile($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11)',[actor.membershipId,actor.role,ref.draftId,ref.templateVersion,ref.assetId,ref.sourceTemplateVersion,ref.sourceVersion,ref.sha256,ref.rendererProfile,ref.inspectorVersion,ref.inventorySha256])).rows[0];
     if(proof.state!=='eligible')assertState(proof);
     if(map.some(m=>!proof.inventory.fields.some(f=>f.name===m.pdfField))||proof.inventory.fields.some(f=>f.required&&!map.some(m=>m.pdfField===f.name)))fail('SOURCE_BINDING_MAPPING');
     let bytes;try{bytes=await readPrivateStorageObjectVerified({adapter:storage,storageKey:proof.storage_key,expectedSha256:ref.sha256,expectedSize:proof.byte_size});}catch{fail('SOURCE_BINDING_UNAVAILABLE');}finally{bytes?.fill(0);}
    }
    return assertState((await db.query('SELECT app_bind_template_source($1,$2,$3,$4,$5) outcome',[actor.membershipId,actor.role,nonce.keyHash,JSON.stringify(ref),JSON.stringify(map)])).rows[0].outcome);
   });
  },
  async lookup(identity,input){const ref=outcomeInput(input);return transact(identity,async(db,actor)=>{const result=await outcome(db,actor,ref,false);if(result.state==='conflict')fail('SOURCE_BINDING_CONFLICT');return immutable(result);});},
  async cancel(identity,input){const ref=outcomeInput(input);return transact(identity,async(db,actor)=>{const result=await outcome(db,actor,ref,true);if(result.state==='conflict')fail('SOURCE_BINDING_CONFLICT');return immutable(result);});},
  async load(identity,input){
   if(!closed(input,['draftId','templateVersion','bindingId','bindingSha256'])||!['draftId','bindingId'].every(k=>typeof input[k]==='string'&&uuid.test(input[k]))||!positive(input.templateVersion)||typeof input.bindingSha256!=='string'||!sha.test(input.bindingSha256))fail('SOURCE_BINDING_INPUT');
   const ref={...input,draftId:input.draftId.toLowerCase(),bindingId:input.bindingId.toLowerCase()};let bytes;
   try{return await transact(identity,async(db,actor)=>{
    const result=(await db.query('SELECT * FROM app_load_template_binding($1,$2,$3,$4,$5,$6)',[actor.membershipId,actor.role,ref.draftId,ref.templateVersion,ref.bindingId,ref.bindingSha256])).rows[0];if(result?.state!=='eligible')assertState(result);
    try{bytes=await readPrivateStorageObjectVerified({adapter:storage,storageKey:result.storage_key,expectedSha256:result.binding.reference.sha256,expectedSize:result.byte_size});}catch{fail('SOURCE_BINDING_UNAVAILABLE');}
    return Object.freeze({binding:immutable(result.binding),inventory:immutable(result.inventory),bytes,byteSize:result.byte_size});
   });}catch(error){bytes?.fill(0);throw error;}
  },
 });
}
