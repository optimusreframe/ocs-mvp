import {withPooledTransaction} from '../db/pooled-transaction.js';
import {createDocumentFamilyInventorySnapshot as snapshot} from './document-family-retention-inventory.js';
const uuid=/^[a-f0-9]{8}-[a-f0-9]{4}-[1-8][a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/i,sha=/^[a-f0-9]{64}$/;
const fail=code=>Object.assign(Error('The human review command could not be confirmed.'),{code:'DOCUMENT_FAMILY_INTENT_'+code});
const closed=(v,keys)=>Boolean(v&&typeof v==='object'&&[Object.prototype,null].includes(Object.getPrototypeOf(v))&&Reflect.ownKeys(v).length===keys.length&&keys.every(k=>{const d=Object.getOwnPropertyDescriptor(v,k);return d&&Object.hasOwn(d,'value')&&d.enumerable}));
export function familyIntentIdentity(raw){
 if(!closed(raw,['documentId','commandKind','commandId','requestId','evidenceId','proposalFingerprint','result'])||!['documentId','commandId','requestId','evidenceId'].every(k=>typeof raw[k]==='string'&&uuid.test(raw[k]))||typeof raw.proposalFingerprint!=='string'||!sha.test(raw.proposalFingerprint)||!['request','decide'].includes(raw.commandKind)||(raw.commandKind==='request'?(raw.commandId.toLowerCase()!==raw.requestId.toLowerCase()||raw.result!==null):!['accepted_for_planning','rejected'].includes(raw.result)))throw fail('INVALID');
 return Object.freeze({...raw,...Object.fromEntries(['documentId','commandId','requestId','evidenceId'].map(k=>[k,raw[k].toLowerCase()]))});
}
export function verifyFamilyIntentOutcome(raw,actor,identity){
 if(raw===null)return null;
 if(!closed(raw,['kind','agencyId','membershipId','documentId','commandKind','commandId','requestId','evidenceId','proposalFingerprint','result','state','factId','cancelledAt','private','executionAllowed','effectAuthorization','retentionStartApproved'])||raw.kind!=='ocs-document-family-review-intent-v1'||raw.agencyId!==actor.agencyId||raw.membershipId!==actor.membershipId||Object.keys(identity).some(k=>raw[k]!==identity[k])||raw.private!==true||raw.executionAllowed!==false||raw.effectAuthorization!==false||raw.retentionStartApproved!==false||!['unknown','committed','cancelled'].includes(raw.state))throw fail('UNAVAILABLE');
 if(raw.state==='committed'?(raw.factId!==identity.commandId||raw.cancelledAt!==null):raw.factId!==null)throw fail('UNAVAILABLE');
 if(raw.state==='cancelled'?(typeof raw.cancelledAt!=='string'||raw.cancelledAt.length>40||!/^\d{4}-\d{2}-\d{2}T(?:[01]\d|2[0-3]):[0-5]\d:[0-5]\d(?:\.\d{1,6})?(?:Z|[+-](?:[01]\d|2[0-3]):[0-5]\d)$/.test(raw.cancelledAt)||!Number.isFinite(Date.parse(raw.cancelledAt))||new Date(raw.cancelledAt.slice(0,10)+'T00:00:00Z').toISOString().slice(0,10)!==raw.cancelledAt.slice(0,10)):raw.cancelledAt!==null)throw fail('UNAVAILABLE');
 return snapshot(raw).inventory;
}
export function createDocumentFamilyReviewIntentRepository({pool,current=()=>true}={}){
 if(!pool||typeof pool.connect!=='function'||typeof current!=='function')throw TypeError('An explicit human review pool and current context are required.');
 const check=signal=>{let live=false;try{live=current()===true}catch{}if(!live)throw fail('CONTEXT_CHANGED');if(signal?.aborted)throw fail('ABORTED');};
 async function run(kind,rawActor,rawIdentity,{signal}={}){
  if(!rawActor||rawActor.role!=='agency_admin'||!['id','agencyId','membershipId'].every(k=>typeof rawActor[k]==='string'&&uuid.test(rawActor[k]))||(signal!==undefined&&!(signal instanceof AbortSignal)))throw fail('INVALID');
  const actor=Object.freeze(Object.fromEntries(['id','agencyId','membershipId'].map(k=>[k,rawActor[k].toLowerCase()]))),identity=familyIntentIdentity(rawIdentity);check(signal);
  try{const value=await withPooledTransaction(pool,async db=>{
   check(signal);await db.query('SET TRANSACTION ISOLATION LEVEL READ COMMITTED');check(signal);await db.query("SET LOCAL lock_timeout='3000ms'");check(signal);await db.query("SET LOCAL statement_timeout='10000ms'");check(signal);await db.query("SELECT set_config('ocs.agency_id',$1,true),set_config('ocs.actor_id',$2,true)",[actor.agencyId,actor.id]);check(signal);await db.query('SET LOCAL ROLE ocs_app');check(signal);
   const args=[actor.agencyId,identity.documentId,identity.requestId,identity.commandId,actor.membershipId,identity.commandKind,identity.evidenceId,identity.proposalFingerprint,identity.result],sql='SELECT public.app_'+(kind==='cancel'?'cancel':'read')+'_document_family_review_command($1,$2,$3,$4,$5,$6,$7,$8,$9) AS value';const response=await db.query(sql,args);check(signal);const out=verifyFamilyIntentOutcome(response.rows?.[0]?.value,actor,identity);if(kind==='cancel'&&out?.state==='unknown')throw fail('UNAVAILABLE');check(signal);return out;
  });check(signal);return value;}catch(error){check(signal);const codes={'42501':'FORBIDDEN','P2216':'NOT_INDEPENDENT','23505':'CONFLICT','40001':'CONTEXT_CHANGED','22023':'INVALID','P2219':'CANCELLED'};throw fail(codes[error?.code]??'UNAVAILABLE');}
 }
 return Object.freeze({read:(actor,identity,options)=>run('read',actor,identity,options),cancel:(actor,identity,options)=>run('cancel',actor,identity,options)});
}
