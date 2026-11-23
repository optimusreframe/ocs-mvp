import { createHash, randomUUID } from 'node:crypto';
import { normalizeActorContext } from '../actors.js';
import { assertPrivateStorageAdapter, readPrivateStorageObjectVerified } from './private-storage.js';
import { PDF_TEMPLATE_FORM_PROFILE, PDF_TEMPLATE_LIMITS } from './pdf-template-form.js';

const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const hash = bytes => createHash('sha256').update(bytes).digest('hex');
const closed = (v, keys) => v && Object.getPrototypeOf(v) === Object.prototype && Reflect.ownKeys(v).length === keys.length && keys.every(k => Object.hasOwn(Object.getOwnPropertyDescriptor(v, k) ?? {}, 'value'));
export class TemplateSourceAssetError extends Error { constructor(code) { super(code); this.code = code; } }
const fail = code => { throw new TemplateSourceAssetError(code); };
const fields = `id,template_draft_id AS "draftId",template_version AS "templateVersion",source_version AS version,content_sha256 AS sha256,byte_size AS "byteSize",media_type AS "mediaType",renderer_profile AS "rendererProfile",status,scan_status AS "scanStatus",created_at AS "createdAt",storage_key AS "storageKey",creation_request_hash AS "requestHash"`;
const project = row => Object.freeze(Object.fromEntries(['id','draftId','templateVersion','version','sha256','byteSize','mediaType','rendererProfile','status','scanStatus','createdAt'].map(k => [k, k === 'createdAt' ? row[k].toISOString() : row[k]])));
function references(input, keys) {
  if (!closed(input, keys) || typeof input.draftId !== 'string' || typeof input.key !== 'string' || !uuid.test(input.draftId) || !uuid.test(input.key) || !Number.isSafeInteger(input.templateVersion) || input.templateVersion < 1 || input.templateVersion > 2147483647) fail('SOURCE_ASSET_INPUT');
}
const requestHash = ref => hash(JSON.stringify({ draftId: ref.draftId, templateVersion: ref.templateVersion, sha256: ref.sha256, byteSize: ref.byteSize, profile: PDF_TEMPLATE_FORM_PROFILE }));

// Internal service only: callers must supply a server-authenticated actor, never request-body identity.
export function createTemplateSourceAssetRepository({ pool, privateStorageAdapter }) {
  if (!pool || typeof pool.connect !== 'function') throw TypeError('Template source assets require a pool.');
  const storage = assertPrivateStorageAdapter(privateStorageAdapter);
  async function transact(identity, operation) {
    const verifiedActor = normalizeActorContext(identity); if (!verifiedActor) fail('SOURCE_ASSET_DENIED');
    const actor = Object.freeze({ ...verifiedActor, id: verifiedActor.id.toLowerCase(), agencyId: verifiedActor.agencyId.toLowerCase(), membershipId: verifiedActor.membershipId.toLowerCase() });
    const db = await pool.connect(); let written = null, commitAttempted = false, discard = false;
    try {
      await db.query('BEGIN');
      await db.query("SET LOCAL lock_timeout='5s'");
      await db.query("SET LOCAL statement_timeout='15s'");
      await db.query("SELECT set_config('ocs.agency_id',$1,true),set_config('ocs.actor_id',$2,true)", [actor.agencyId, actor.id]);
      if (!(await db.query('SELECT app_lock_template_source_asset_authority($1,$2) allowed', [actor.membershipId, actor.role])).rows[0]?.allowed) fail('SOURCE_ASSET_DENIED');
      const result = await operation(db, actor, key => { written = key; });
      commitAttempted = true; await db.query('COMMIT');
      return result;
    } catch (error) {
      let rolledBack = false;
      try { await db.query('ROLLBACK'); rolledBack = true; } catch { discard = true; }
      // A lost COMMIT acknowledgement is not proof of rollback. Preserve its object/nonce for lookup.
      if (written && rolledBack && !commitAttempted) {
        try { await storage.remove({ storageKey: written }); } catch { fail('SOURCE_ASSET_CLEANUP_PENDING'); }
      }
      if (commitAttempted) fail('SOURCE_ASSET_COMMIT_UNCERTAIN');
      if (error instanceof TemplateSourceAssetError) throw error;
      fail('SOURCE_ASSET_FAILED');
    } finally { db.release(discard); }
  }
  async function verified(row) {
    try { const bytes = await readPrivateStorageObjectVerified({ adapter: storage, storageKey: row.storageKey, expectedSha256: row.sha256, expectedSize: row.byteSize }); bytes.fill(0); return true; } catch { return false; }
  }
  async function creationState(db,actor,ref,cancel=false){
    const state=(await db.query('SELECT app_template_source_creation_outcome($1,$2,$3,$4,$5,$6,$7,$8) state',[actor.membershipId,actor.role,hash(ref.key),ref.draftId,ref.templateVersion,ref.sha256,ref.byteSize,cancel])).rows[0]?.state;
    if(!['unknown','committed','cancelled'].includes(state))fail(({conflict:'SOURCE_ASSET_CONFLICT',denied:'SOURCE_ASSET_DENIED',quota_actor:'SOURCE_ASSET_FENCE_QUOTA_ACTOR',quota_agency:'SOURCE_ASSET_FENCE_QUOTA_AGENCY',isolation:'SOURCE_ASSET_ISOLATION'})[state]??'SOURCE_ASSET_FAILED');
    return state;
  }
  async function prior(db, actor, ref) {
    await db.query('SELECT pg_advisory_xact_lock(hashtextextended($1,0))', [`${actor.agencyId}:${actor.id}:template-source:${hash(ref.key)}`]);
    if(await creationState(db,actor,ref)==='cancelled')return {cancelled:true};
    const row = (await db.query(`SELECT ${fields} FROM document_template_source_assets WHERE agency_id=$1 AND created_by=$2 AND creation_key_hash=$3`, [actor.agencyId, actor.id, hash(ref.key)])).rows[0];
    if (row && row.requestHash !== requestHash(ref)) fail('SOURCE_ASSET_CONFLICT');
    return row;
  }
  const readKeys=['draftId','templateVersion','assetId','sourceTemplateVersion','sourceVersion','sha256','rendererProfile','inspectorVersion'];
  const positive=value=>Number.isSafeInteger(value)&&value>0&&value<=2147483647;
  function readReferences(input,includeBytes){
    if(!closed(input,includeBytes?[...readKeys,'inventorySha256']:readKeys)
      ||!['draftId','assetId'].every(k=>typeof input[k]==='string'&&uuid.test(input[k]))
      ||!['templateVersion','sourceTemplateVersion','sourceVersion'].every(k=>positive(input[k]))
      ||typeof input.sha256!=='string'||!/^[a-f0-9]{64}$/.test(input.sha256)
      ||input.rendererProfile!==PDF_TEMPLATE_FORM_PROFILE||input.inspectorVersion!=='acroform-inspector-v1'
      ||includeBytes&&(typeof input.inventorySha256!=='string'||!/^[a-f0-9]{64}$/.test(input.inventorySha256)))fail('SOURCE_ASSET_INPUT');
    return Object.freeze({...input,draftId:input.draftId.toLowerCase(),assetId:input.assetId.toLowerCase()});
  }
  async function consume(identity,input,includeBytes){
    const ref=readReferences(input,includeBytes);let bytes;
    try{
      const result=await transact(identity,async(db,actor)=>{
        const row=(await db.query('SELECT * FROM app_read_template_source_profile($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11)',[actor.membershipId,actor.role,ref.draftId,ref.templateVersion,ref.assetId,ref.sourceTemplateVersion,ref.sourceVersion,ref.sha256,ref.rendererProfile,ref.inspectorVersion,includeBytes?ref.inventorySha256:null])).rows[0];
        if(row?.state!=='eligible')fail(({not_found:'SOURCE_ASSET_NOT_FOUND',stale:'SOURCE_ASSET_STALE',not_clean:'SOURCE_ASSET_NOT_CLEAN'})[row?.state]??'SOURCE_ASSET_FAILED');
        try{bytes=await readPrivateStorageObjectVerified({adapter:storage,storageKey:row.storage_key,expectedSha256:ref.sha256,expectedSize:row.byte_size});}catch{fail('SOURCE_ASSET_UNAVAILABLE');}
        const reference=Object.freeze({...ref,inventorySha256:row.inventory_sha256});
        const inventory=Object.freeze({...row.inventory,source:Object.freeze({...row.inventory.source}),fields:Object.freeze(row.inventory.fields.map(field=>Object.freeze({...field})))});
        return Object.freeze({reference,inventory,byteSize:row.byte_size,mediaType:'application/pdf',...(includeBytes?{bytes}:{})});
      });
      if(!includeBytes)bytes?.fill(0);return result;
    }catch(error){bytes?.fill(0);throw error;}
  }
  return Object.freeze({
    async register(identity, input) {
      references(input, ['draftId','templateVersion','key','bytes']);
      if (!(input.bytes instanceof Uint8Array) || input.bytes.buffer instanceof SharedArrayBuffer || input.bytes.length < 8 || input.bytes.length > PDF_TEMPLATE_LIMITS.sourceBytes) fail('SOURCE_ASSET_INPUT');
      const bytes = Buffer.from(input.bytes); if (bytes.subarray(0, 5).toString() !== '%PDF-') fail('SOURCE_ASSET_INPUT');
      const ref = { draftId: input.draftId, templateVersion: input.templateVersion, key: input.key, sha256: hash(bytes), byteSize: bytes.length };
      try { return await transact(identity, async (db, actor, writing) => {
        const existing = await prior(db, actor, ref);
        if (existing?.cancelled) fail('SOURCE_ASSET_CANCELLED');
        if (existing) { if (!await verified(existing)) fail('SOURCE_ASSET_UNAVAILABLE'); return project(existing); }
        const budget = (await db.query('SELECT app_check_template_source_budget($1,$2,$3,$4,$5) state', [actor.membershipId,actor.role,ref.draftId,ref.templateVersion,ref.byteSize])).rows[0]?.state;
        if (budget !== 'eligible') fail(({denied:'SOURCE_ASSET_DENIED',not_found:'SOURCE_ASSET_NOT_FOUND',stale:'SOURCE_ASSET_STALE',quota_history:'SOURCE_ASSET_QUOTA_HISTORY',quota_assets:'SOURCE_ASSET_QUOTA_ASSETS',quota_bytes:'SOURCE_ASSET_QUOTA_BYTES',isolation:'SOURCE_ASSET_ISOLATION'})[budget] ?? 'SOURCE_ASSET_FAILED');
        const parent = (await db.query('SELECT version,status FROM agency_document_template_drafts WHERE agency_id=$1 AND id=$2 FOR UPDATE', [actor.agencyId, ref.draftId])).rows[0];
        if (!parent) fail('SOURCE_ASSET_NOT_FOUND');
        if (parent.status !== 'draft' || parent.version !== ref.templateVersion) fail('SOURCE_ASSET_STALE');
        const version = (await db.query('SELECT COALESCE(max(source_version),0)+1 version FROM document_template_source_assets WHERE agency_id=$1 AND template_draft_id=$2', [actor.agencyId, ref.draftId])).rows[0].version;
        const id = randomUUID(), storageKey = `${actor.agencyId}/template-sources/${id}/${ref.sha256}.quarantine`;
        writing(storageKey); await storage.write({ storageKey, bytes });
        if (!await verified({ storageKey, sha256: ref.sha256, byteSize: ref.byteSize })) fail('SOURCE_ASSET_UNAVAILABLE');
        const row = (await db.query(`INSERT INTO document_template_source_assets(agency_id,id,template_draft_id,template_version,source_version,content_sha256,byte_size,renderer_profile,storage_key,created_by,created_by_membership,created_by_role,creation_key_hash,creation_request_hash) VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14) RETURNING ${fields}`, [actor.agencyId,id,ref.draftId,ref.templateVersion,version,ref.sha256,ref.byteSize,PDF_TEMPLATE_FORM_PROFILE,storageKey,actor.id,actor.membershipId,actor.role,hash(ref.key),requestHash(ref)])).rows[0];
        return project(row);
      }); } finally { bytes.fill(0); }
    },
    async lookupCreation(identity, input) {
      references(input, ['draftId','templateVersion','key','sha256','byteSize']);
      if (typeof input.sha256 !== 'string' || !/^[a-f0-9]{64}$/.test(input.sha256) || !Number.isSafeInteger(input.byteSize) || input.byteSize < 8 || input.byteSize > PDF_TEMPLATE_LIMITS.sourceBytes) fail('SOURCE_ASSET_INPUT');
      const ref = { ...input };
      return transact(identity, async (db, actor) => { const row = await prior(db, actor, ref); return row?.cancelled ? {state:'cancelled',asset:null} : !row ? { state: 'unknown', asset: null } : await verified(row) ? { state: 'committed', asset: project(row) } : { state: 'committed_unavailable', asset: null }; });
    },
    async cancelCreation(identity,input){
      references(input,['draftId','templateVersion','key','sha256','byteSize']);
      if(typeof input.sha256!=='string'||!/^[a-f0-9]{64}$/.test(input.sha256)||!Number.isSafeInteger(input.byteSize)||input.byteSize<8||input.byteSize>PDF_TEMPLATE_LIMITS.sourceBytes)fail('SOURCE_ASSET_INPUT');
      const ref={...input};return transact(identity,async(db,actor)=>{const state=await creationState(db,actor,ref,true);if(state==='cancelled')return{state,asset:null};const row=await prior(db,actor,ref);if(!row||row.cancelled)fail('SOURCE_ASSET_FAILED');return await verified(row)?{state:'committed',asset:project(row)}:{state:'committed_unavailable',asset:null}});
    },
    async readLifecycle(identity,input){
      const reference=readReferences(input,false);
      return transact(identity,async(db,actor)=>{
        const row=(await db.query('SELECT state,scan_state,scan_retry,scan_lease_expired,profile_state,profile_retry,profile_lease_expired,review_eligible,inventory_sha256 FROM app_read_template_source_lifecycle($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)',[actor.membershipId,actor.role,reference.draftId,reference.templateVersion,reference.assetId,reference.sourceTemplateVersion,reference.sourceVersion,reference.sha256,reference.rendererProfile,reference.inspectorVersion])).rows[0];
        if(row?.state!=='current')fail(({not_found:'SOURCE_ASSET_NOT_FOUND',stale:'SOURCE_ASSET_STALE'})[row?.state]??'SOURCE_ASSET_FAILED');
        function stage(state,retry,expired,allowed){if(!allowed.includes(state)||typeof expired!=='boolean'||expired&&state!=='leased'||!(retry===null||state==='queued'&&Number.isSafeInteger(retry)&&retry>=0&&retry<=3600))fail('SOURCE_ASSET_FAILED');return Object.freeze({state,retryAfterSeconds:retry,leaseExpired:expired})}
        const scan=stage(row.scan_state,row.scan_retry,row.scan_lease_expired,['queued','leased','clean','rejected','failed','inconsistent']),profile=stage(row.profile_state,row.profile_retry,row.profile_lease_expired,['blocked','queued','leased','accepted','rejected','failed','inconsistent']);
        if(typeof row.review_eligible!=='boolean'||(row.review_eligible?scan.state!=='clean'||profile.state!=='accepted'||typeof row.inventory_sha256!=='string'||!/^[a-f0-9]{64}$/.test(row.inventory_sha256):row.inventory_sha256!==null||profile.state==='accepted'))fail('SOURCE_ASSET_FAILED');
        return Object.freeze({reference,metadataOnly:true,reviewEligible:row.review_eligible,scan,profile,inventorySha256:row.inventory_sha256});
      });
    },
    async readInventory(identity,input){return consume(identity,input,false);},
    async loadForRendering(identity,input){return consume(identity,input,true);},
  });
}
