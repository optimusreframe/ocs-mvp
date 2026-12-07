import { createHash, randomBytes, randomUUID } from 'node:crypto';
import { encryptProviderCursor } from '../imports/provider-cursor-envelope.js';

export async function seedClaimWizardSummaries(admin, agencyId, actorId, count) {
  const privateMarker = 'Synthetic-private-' + randomUUID();
  const worker = randomUUID(), batch = randomUUID();
  const source = 'ClaimWizard';
  const keyRing = { activeKeyId: 'synthetic-summary', keys: new Map([['synthetic-summary', randomBytes(32)]]) };
  const envelope = encryptProviderCursor(privateMarker, { agencyId, source, keyRing });
  const db = await admin.connect();
  try {
    await db.query('BEGIN');
    await db.query(`INSERT INTO provider_import_sync_checkpoints
      (agency_id,source,status,cursor_key_id,cursor_envelope,cursor_expires_at,version,snapshot_generation)
      VALUES($1,$2,'ready',$3,$4,now()+interval '1 hour',3,2)`, [agencyId, source, keyRing.activeKeyId, envelope]);
    await db.query(`INSERT INTO provider_import_source_status
      (agency_id,source,status,checkpoint_version,snapshot_generation,attempt_count,last_attempt_id,
       last_attempt_started_at,last_attempt_finished_at,last_attempt_result)
      VALUES($1,$2,'ready',3,2,4,gen_random_uuid(),now()-interval '1 minute',now(),'succeeded')`, [agencyId, source]);
    const ids = [];
    const payload = JSON.stringify([{sourceRecordId:privateMarker, customerName:privateMarker, propertyAddress:privateMarker}]);
    const hash = createHash('sha256').update(payload).digest();
    for (let i=0; i<count; i++) {
      const id = randomUUID();
      ids.push(id);
      await db.query(`INSERT INTO provider_import_review_proposals
        (agency_id,source,id,page_key,checkpoint_version,snapshot_generation,worker_runtime_id,items,item_count,payload_hash,created_at)
        VALUES($1,$2,$3,$4,$5,$6,$7,$8,1,$9,
          timestamptz '2026-01-01T12:00:00Z' - $10::integer * interval '1 microsecond')`,
        [agencyId,source,id,randomBytes(32).toString('hex'),i===count-1?1:3,i===count-1?1:2,worker,payload,hash,i]);
    }
    await db.query(`INSERT INTO import_batches(id,agency_id,source,source_mode,status,items,item_count,created_by)
      VALUES($1,$2,$3,'provider_sync_review','draft',$4,1,$5)`, [batch,agencyId,source,payload,actorId]);
    await db.query(`INSERT INTO provider_import_review_conversions(agency_id,proposal_id,batch_id,created_by,request_hash)
      VALUES($1,$2,$3,$4,$5)`, [agencyId,ids[0],batch,actorId,hash]);
    await db.query('COMMIT');
    return {ids,batch,privateMarker,worker};
  } catch (error) {
    await db.query('ROLLBACK');
    throw error;
  } finally {
    db.release();
    envelope.fill(0);
    keyRing.keys.get(keyRing.activeKeyId).fill(0);
  }
}
