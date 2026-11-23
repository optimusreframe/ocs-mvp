import { createHash, randomUUID } from 'node:crypto';
import { normalizeActorContext } from '../actors.js';
import { withPooledTransaction, pooledTransactionAllowsRollbackCleanup } from '../db/pooled-transaction.js';
import { assertPrivateStorageAdapter, readPrivateStorageObjectVerified } from '../documents/private-storage.js';
import { AGENCY_LOGO_IMAGE_PROFILE, AGENCY_LOGO_IMAGE_LIMITS, copyAgencyLogoImageInput } from './logo-image.js';
import { prepareAgencyLogoImage } from './logo-image-isolated.js';

const uuid=/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const sha=/^[a-f0-9]{64}$/;
const hash=bytes=>createHash('sha256').update(bytes).digest('hex');
const closed=(v,keys)=>v&&Object.getPrototypeOf(v)===Object.prototype&&Reflect.ownKeys(v).length===keys.length&&keys.every(k=>Object.hasOwn(Object.getOwnPropertyDescriptor(v,k)??{},'value'));
export class AgencyLogoAssetError extends Error {constructor(code){super('Private agency logo operation could not be completed.');this.code=code;}}
const fail=code=>{throw new AgencyLogoAssetError(code);};
const fields='id,asset_version AS version,expected_settings_version AS "settingsVersion",content_sha256 AS sha256,byte_size AS "byteSize",width,height,media_type AS "mediaType",image_profile AS profile,status,scan_status AS "scanStatus",created_at AS "createdAt",storage_key AS "storageKey"';
function base(input,keys){
 if(!closed(input,keys)||typeof input.key!=='string'||!uuid.test(input.key)||!Number.isSafeInteger(input.settingsVersion)||input.settingsVersion<1||input.settingsVersion>2147483647)fail('LOGO_ASSET_INPUT');
 return{key:input.key.toLowerCase(),settingsVersion:input.settingsVersion};
}
function reference(input){
 const ref=base(input,['key','settingsVersion','sourceSha256','sourceByteSize']);
 if(typeof input.sourceSha256!=='string'||!sha.test(input.sourceSha256)||!Number.isSafeInteger(input.sourceByteSize)||input.sourceByteSize<1||input.sourceByteSize>AGENCY_LOGO_IMAGE_LIMITS.bytes)fail('LOGO_ASSET_INPUT');
 return{...ref,sourceSha256:input.sourceSha256,sourceByteSize:input.sourceByteSize};
}
const requestHash=ref=>hash(JSON.stringify({settingsVersion:ref.settingsVersion,sourceSha256:ref.sourceSha256,sourceByteSize:ref.sourceByteSize,profile:AGENCY_LOGO_IMAGE_PROFILE}));
const project=row=>Object.freeze(Object.fromEntries(['id','version','settingsVersion','sha256','byteSize','width','height','mediaType','profile','status','scanStatus','createdAt'].map(k=>[k,k==='createdAt'?row[k].toISOString():row[k]])));
const result=(state,asset=null)=>Object.freeze({state,asset});

// Internal construction candidate. Identity must come from server authentication, never request data.
export function createAgencyLogoAssetRepository({pool,privateStorageAdapter}){
 if(!pool||typeof pool.connect!=='function')throw TypeError('A scoped PostgreSQL pool is required.');
 const storage=assertPrivateStorageAdapter(privateStorageAdapter);
 async function transact(identity,operation){
  const normalized=normalizeActorContext(identity);if(!normalized||normalized.role!=='agency_admin')fail('LOGO_ASSET_DENIED');
  const actor=Object.freeze({...normalized,id:normalized.id.toLowerCase(),agencyId:normalized.agencyId.toLowerCase(),membershipId:normalized.membershipId.toLowerCase()});
  let written=null,operationCompleted=false;
  try{return await withPooledTransaction(pool,async db=>{
   try{
    await db.query("SET LOCAL lock_timeout='5s'");await db.query("SET LOCAL statement_timeout='15s'");
    await db.query("SELECT set_config('ocs.agency_id',$1,true),set_config('ocs.actor_id',$2,true)",[actor.agencyId,actor.id]);
    if(!(await db.query('SELECT app_lock_agency_logo_admin($1,$2) allowed',[actor.membershipId,actor.role])).rows[0]?.allowed)fail('LOGO_ASSET_DENIED');
    const value=await operation(db,actor,key=>{written=key;});operationCompleted=true;return value;
   }catch(error){if(error instanceof AgencyLogoAssetError)throw error;fail('LOGO_ASSET_FAILED');}
  });}catch(error){
   const cleanupAllowed=pooledTransactionAllowsRollbackCleanup(error);
   if(written&&cleanupAllowed){try{await storage.remove({storageKey:written});}catch{fail('LOGO_ASSET_CLEANUP_PENDING');}}
   if(operationCompleted||written&&!cleanupAllowed)fail('LOGO_ASSET_OUTCOME_UNCERTAIN');
   if(error instanceof AgencyLogoAssetError)throw error;fail('LOGO_ASSET_FAILED');
  }
 }
 async function outcome(db,actor,ref,cancel=false){
  const state=(await db.query('SELECT app_agency_logo_creation_outcome($1,$2,$3,$4,$5,$6) state',[actor.membershipId,actor.role,hash(ref.key),requestHash(ref),ref.settingsVersion,cancel])).rows[0]?.state;
  if(!['unknown','committed','cancelled'].includes(state))fail(({conflict:'LOGO_ASSET_CONFLICT',denied:'LOGO_ASSET_DENIED',quota_actor:'LOGO_ASSET_QUOTA_ACTOR',quota_agency:'LOGO_ASSET_QUOTA_AGENCY'})[state]??'LOGO_ASSET_FAILED');return state;
 }
 async function prior(db,actor,ref){return(await db.query(`SELECT ${fields} FROM agency_logo_assets WHERE agency_id=$1 AND created_by=$2 AND creation_key_hash=$3`,[actor.agencyId,actor.id,hash(ref.key)])).rows[0];}
 async function verified(row){let bytes;try{bytes=await readPrivateStorageObjectVerified({adapter:storage,storageKey:row.storageKey,expectedSha256:row.sha256,expectedSize:row.byteSize});return true;}catch{return false;}finally{bytes?.fill(0);}}
 async function committed(db,actor,ref){const row=await prior(db,actor,ref);if(!row)fail('LOGO_ASSET_FAILED');return await verified(row)?result('committed',project(row)):result('committed_unavailable');}
 return Object.freeze({
  async readScanLifecycle(identity,input){
   if(!closed(input,['assetId','assetVersion','sha256'])||typeof input.assetId!=='string'||!uuid.test(input.assetId)||!Number.isSafeInteger(input.assetVersion)||input.assetVersion<1||input.assetVersion>2147483647||typeof input.sha256!=='string'||!sha.test(input.sha256))fail('LOGO_ASSET_INPUT');
   const ref=Object.freeze({assetId:input.assetId.toLowerCase(),assetVersion:input.assetVersion,sha256:input.sha256});
   return transact(identity,async(db,actor)=>{
    const row=(await db.query('SELECT * FROM app_read_agency_logo_scan_lifecycle($1,$2,$3,$4,$5)',[actor.membershipId,actor.role,ref.assetId,ref.assetVersion,ref.sha256])).rows[0];
    if(row?.state!=='current')fail(({denied:'LOGO_ASSET_DENIED',not_found:'LOGO_ASSET_NOT_FOUND',stale:'LOGO_ASSET_STALE'})[row?.state]??'LOGO_ASSET_FAILED');
    if(!['queued','leased','clean','rejected','failed','inconsistent'].includes(row.scan_state)||!Number.isSafeInteger(row.attempts)||row.attempts<0||row.attempts>5||typeof row.lease_expired!=='boolean'||row.lease_expired&&row.scan_state!=='leased'||typeof row.review_eligible!=='boolean'||row.review_eligible&&row.scan_state!=='clean'||row.retry_after_seconds!==null&&(row.scan_state!=='queued'||!Number.isSafeInteger(row.retry_after_seconds)||row.retry_after_seconds<0||row.retry_after_seconds>3600))fail('LOGO_ASSET_FAILED');
    return Object.freeze({reference:ref,metadataOnly:true,publicationAllowed:false,reviewEligible:row.review_eligible,scan:Object.freeze({state:row.scan_state,attempts:row.attempts,retryAfterSeconds:row.retry_after_seconds,leaseExpired:row.lease_expired})});
   });
  },
  async register(identity,input){
   const baseRef=base(input,['key','settingsVersion','bytes']);let bytes;try{bytes=copyAgencyLogoImageInput(input.bytes);}catch{fail('LOGO_ASSET_INPUT');}
   const ref={...baseRef,sourceSha256:hash(bytes),sourceByteSize:bytes.length};let canonical;
   try{return await transact(identity,async(db,actor,writing)=>{
    const state=await outcome(db,actor,ref);if(state==='cancelled')fail('LOGO_ASSET_CANCELLED');
    if(state==='committed'){const current=await committed(db,actor,ref);if(current.state!=='committed')fail('LOGO_ASSET_UNAVAILABLE');return current.asset;}
    const agency=(await db.query('SELECT settings_version AS version FROM agencies WHERE id=$1',[actor.agencyId])).rows[0];
    if(agency?.version!==ref.settingsVersion)fail('LOGO_ASSET_STALE');
    const budget=(await db.query('SELECT COALESCE(max(asset_version),0)+1 version,count(*)::integer count FROM agency_logo_assets WHERE agency_id=$1',[actor.agencyId])).rows[0];if(!budget||budget.count>=64)fail('LOGO_ASSET_QUOTA_ASSETS');
    try{canonical=await prepareAgencyLogoImage(bytes);}catch(error){fail(['LOGO_IMAGE_BUSY','LOGO_IMAGE_TIMEOUT','LOGO_IMAGE_ABORTED','LOGO_IMAGE_WORKER'].includes(error?.code)?'LOGO_ASSET_IMAGE_UNAVAILABLE':'LOGO_ASSET_IMAGE_INVALID');}
    const id=randomUUID(),storageKey=`${actor.agencyId}/branding/logos/${id}/${canonical.sha256}.quarantine`;
    writing(storageKey);await storage.write({storageKey,bytes:canonical.bytes});
    if(!await verified({storageKey,sha256:canonical.sha256,byteSize:canonical.byteSize}))fail('LOGO_ASSET_UNAVAILABLE');
    const row=(await db.query(`INSERT INTO agency_logo_assets(agency_id,id,asset_version,expected_settings_version,content_sha256,byte_size,width,height,media_type,image_profile,storage_key,created_by,created_by_membership,created_by_role,creation_key_hash,creation_request_hash) VALUES($1,$2,$3,$4,$5,$6,$7,$8,'image/png',$9,$10,$11,$12,$13,$14,$15) RETURNING ${fields}`,[actor.agencyId,id,budget.version,ref.settingsVersion,canonical.sha256,canonical.byteSize,canonical.width,canonical.height,AGENCY_LOGO_IMAGE_PROFILE,storageKey,actor.id,actor.membershipId,actor.role,hash(ref.key),requestHash(ref)])).rows[0];
    if(!row)fail('LOGO_ASSET_FAILED');return project(row);
   });}finally{bytes.fill(0);canonical?.bytes.fill(0);}
  },
  async lookupCreation(identity,input){const ref=reference(input);return transact(identity,async(db,actor)=>{const state=await outcome(db,actor,ref);return state==='committed'?committed(db,actor,ref):result(state);});},
  async cancelCreation(identity,input){const ref=reference(input);return transact(identity,async(db,actor)=>{const state=await outcome(db,actor,ref,true);return state==='committed'?committed(db,actor,ref):result(state);});},
 });
}
