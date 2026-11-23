import {createHash} from 'node:crypto';
import {normalizeActorContext} from '../actors.js';
import {withPooledTransaction,pooledTransactionAllowsRollbackCleanup} from '../db/pooled-transaction.js';
import {assertPrivateStorageAdapter} from '../documents/private-storage.js';
import {readVerifiedAgencyLogoContent} from './logo-content.js';
const uuid=/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i,sha=/^[a-f0-9]{64}$/;
const hash=v=>createHash('sha256').update(v).digest('hex');
const closed=(v,keys)=>v&&Object.getPrototypeOf(v)===Object.prototype&&Reflect.ownKeys(v).length===keys.length&&keys.every(k=>Object.hasOwn(Object.getOwnPropertyDescriptor(v,k)??{},'value'));
const positive=v=>Number.isSafeInteger(v)&&v>0&&v<=2147483647;
export class AgencyLogoPublicationError extends Error {constructor(code){super('Agency logo publication operation could not be completed.');this.code=code;}}
const fail=code=>{throw new AgencyLogoPublicationError(code);};
function reference(input,kind){
 if(!closed(input,['key','settingsVersion','assetId','assetVersion','sha256',...(kind===undefined?['kind']:[])])||!['publish','retire'].includes(kind??input.kind)||typeof input.key!=='string'||!uuid.test(input.key)||!positive(input.settingsVersion)||typeof input.assetId!=='string'||!uuid.test(input.assetId)||!positive(input.assetVersion)||typeof input.sha256!=='string'||!sha.test(input.sha256))fail('LOGO_PUBLICATION_INPUT');
 return Object.freeze({kind:kind??input.kind,key:input.key.toLowerCase(),settingsVersion:input.settingsVersion,assetId:input.assetId.toLowerCase(),assetVersion:input.assetVersion,sha256:input.sha256});
}
function currentSnapshot(row){
 if(!closed(row,['settingsVersion','revision','state','asset'])||!positive(row.settingsVersion)||!Number.isSafeInteger(row.revision)||row.revision<0||!['none','published','retired'].includes(row.state)||row.state==='none'&&row.revision!==0||row.state!=='none'&&row.revision<1)fail('LOGO_PUBLICATION_FAILED');
 if(row.state==='published'){if(!closed(row.asset,['id','version','sha256'])||typeof row.asset.id!=='string'||!uuid.test(row.asset.id)||!positive(row.asset.version)||typeof row.asset.sha256!=='string'||!sha.test(row.asset.sha256))fail('LOGO_PUBLICATION_FAILED');}else if(row.asset!==null)fail('LOGO_PUBLICATION_FAILED');
 return Object.freeze({...row,asset:row.asset?Object.freeze({...row.asset}):null,metadataOnly:true,availabilityVerified:false});
}
function commandOutcome(row){
 const errors={denied:'DENIED',conflict:'CONFLICT',quota_actor:'QUOTA_ACTOR',quota_agency:'QUOTA_AGENCY',stale_settings:'STALE_SETTINGS',stale_asset:'STALE_ASSET',not_found:'NOT_FOUND',not_current:'NOT_CURRENT',not_clean:'NOT_CLEAN'};
 if(row&&Object.hasOwn(errors,row.state))fail('LOGO_PUBLICATION_'+errors[row.state]);
 if(!closed(row,['state','effectApplied','resultRevision','resultSettingsVersion'])||!['unknown','committed','cancelled'].includes(row.state))fail('LOGO_PUBLICATION_FAILED');
 if(row.state==='committed'){if(typeof row.effectApplied!=='boolean'||!Number.isSafeInteger(row.resultRevision)||row.resultRevision<0||!positive(row.resultSettingsVersion)||row.effectApplied&&row.resultRevision<1)fail('LOGO_PUBLICATION_FAILED');}
 else if(row.effectApplied!==(row.state==='unknown'?null:false)||row.resultRevision!==null||row.resultSettingsVersion!==null)fail('LOGO_PUBLICATION_FAILED');
 return Object.freeze({...row});
}
// Trusted construction candidate, no HTTP/provider registration or publication of external data.
export function createAgencyLogoPublicationRepository({pool,privateStorageAdapter,storageReadTimeoutMs=5000}){
 if(!pool||typeof pool.connect!=='function'||!Number.isSafeInteger(storageReadTimeoutMs)||storageReadTimeoutMs<100||storageReadTimeoutMs>10000)throw TypeError('A scoped logo publication configuration is required.');
 const storage=assertPrivateStorageAdapter(privateStorageAdapter);
 async function transact(identity,operation){
  const normalized=normalizeActorContext(identity);if(!normalized||normalized.role!=='agency_admin')fail('LOGO_PUBLICATION_DENIED');
  const actor=Object.freeze({...normalized,id:normalized.id.toLowerCase(),agencyId:normalized.agencyId.toLowerCase(),membershipId:normalized.membershipId.toLowerCase()});let mutationAttempted=false,completed=false;
  try{return await withPooledTransaction(pool,async db=>{try{
   await db.query("SET LOCAL lock_timeout='5s'");await db.query("SET LOCAL statement_timeout='15s'");await db.query("SELECT set_config('ocs.agency_id',$1,true),set_config('ocs.actor_id',$2,true)",[actor.agencyId,actor.id]);
   if(!(await db.query('SELECT app_lock_agency_logo_admin($1,$2) allowed',[actor.membershipId,actor.role])).rows[0]?.allowed)fail('LOGO_PUBLICATION_DENIED');
   const value=await operation(db,actor,()=>{mutationAttempted=true;});completed=true;return value;
  }catch(error){if(error instanceof AgencyLogoPublicationError)throw error;fail('LOGO_PUBLICATION_FAILED');}});
  }catch(error){if(completed||mutationAttempted&&!pooledTransactionAllowsRollbackCleanup(error))fail('LOGO_PUBLICATION_OUTCOME_UNCERTAIN');if(error instanceof AgencyLogoPublicationError)throw error;fail('LOGO_PUBLICATION_FAILED');}
 }
 const current=async(db,actor)=>currentSnapshot((await db.query('SELECT app_read_agency_logo_publication($1,$2) publication',[actor.membershipId,actor.role])).rows[0]?.publication);
 const args=(actor,ref)=>[actor.membershipId,actor.role,ref.kind,hash(ref.key),ref.settingsVersion,ref.assetId,ref.assetVersion,ref.sha256];
 const resolve=async(db,actor,ref,cancel=false)=>commandOutcome((await db.query('SELECT app_resolve_agency_logo_command($1,$2,$3,$4,$5,$6,$7,$8,$9) outcome',[...args(actor,ref),cancel])).rows[0]?.outcome);
 async function response(db,actor,ref,outcome){const{key,...visible}=ref;return Object.freeze({reference:Object.freeze(visible),outcome,current:await current(db,actor)});}
 async function verifyObject(row,ref,actor){
  if(!row)fail('LOGO_PUBLICATION_NOT_FOUND');
  let bytes;try{bytes=await readVerifiedAgencyLogoContent({privateStorageAdapter:storage,agencyId:actor.agencyId,assetId:ref.assetId,sha256:ref.sha256,byteSize:row.byteSize,timeoutMs:storageReadTimeoutMs});}catch{fail('LOGO_PUBLICATION_UNAVAILABLE');}finally{bytes?.fill(0);}
 }
 async function apply(identity,input,kind){
  const ref=reference(input,kind);return transact(identity,async(db,actor,mutating)=>{
   const prior=await resolve(db,actor,ref);if(prior.state==='cancelled')fail('LOGO_PUBLICATION_CANCELLED');if(prior.state==='committed')return response(db,actor,ref,prior);
   const before=await current(db,actor);if(before.settingsVersion!==ref.settingsVersion)fail('LOGO_PUBLICATION_STALE_SETTINGS');
   if(kind==='publish'){
    const lifecycle=(await db.query('SELECT * FROM app_read_agency_logo_scan_lifecycle($1,$2,$3,$4,$5)',[actor.membershipId,actor.role,ref.assetId,ref.assetVersion,ref.sha256])).rows[0];
    if(lifecycle?.state!=='current')fail(({denied:'LOGO_PUBLICATION_DENIED',not_found:'LOGO_PUBLICATION_NOT_FOUND',stale:'LOGO_PUBLICATION_STALE_ASSET'})[lifecycle?.state]??'LOGO_PUBLICATION_FAILED');
    if(lifecycle.review_eligible!==true)fail('LOGO_PUBLICATION_NOT_CLEAN');
    await verifyObject((await db.query('SELECT byte_size AS "byteSize" FROM agency_logo_assets WHERE agency_id=$1 AND id=$2',[actor.agencyId,ref.assetId])).rows[0],ref,actor);
   }
   mutating();const outcome=commandOutcome((await db.query('SELECT app_apply_agency_logo_command($1,$2,$3,$4,$5,$6,$7,$8) outcome',args(actor,ref))).rows[0]?.outcome);return response(db,actor,ref,outcome);
  });
 }
 return Object.freeze({
  readCurrent(identity){return transact(identity,(db,actor)=>current(db,actor));},
  publish(identity,input){return apply(identity,input,'publish');},
  retire(identity,input){return apply(identity,input,'retire');},
  async lookupCommand(identity,input){const ref=reference(input);return transact(identity,async(db,actor)=>response(db,actor,ref,await resolve(db,actor,ref)));},
  async cancelCommand(identity,input){const ref=reference(input);return transact(identity,async(db,actor,mutating)=>{mutating();return response(db,actor,ref,await resolve(db,actor,ref,true));});},
 });
}
