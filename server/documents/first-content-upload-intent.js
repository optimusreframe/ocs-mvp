import {createHash} from 'node:crypto';

// Distinguish modern membership-bound byte submissions from legacy, actor-only cache entries.
export function firstUploadRequestHash(originalHash, membershipId) {
  return createHash('sha256').update('document.content.receive.v1:'+membershipId+':'+originalHash).digest('hex');
}

export async function readFirstUploadIntent(db, actor, keyHash) {
  const {rows} = await db.query(`SELECT state,claim_id AS "claimId",document_id AS "documentId",
      artifact_id AS "artifactId",request_hash AS "requestHash"
    FROM claim_document_content_upload_intents
    WHERE agency_id=$1 AND actor_id=$2 AND owner_membership_id=$3 AND key_hash=$4`,
    [actor.agencyId,actor.id,actor.membershipId,keyHash]);
  return rows[0];
}

export async function retainFirstUploadOutcome(db, actor, {claimId,documentId,keyHash,state,artifactId=null,requestHash=null}, fail) {
  const {rows} = await db.query(`INSERT INTO claim_document_content_upload_intents
    (agency_id,actor_id,owner_membership_id,key_hash,claim_id,document_id,state,artifact_id,request_hash)
    VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9) ON CONFLICT(agency_id,actor_id,key_hash) DO NOTHING RETURNING id`,
    [actor.agencyId,actor.id,actor.membershipId,keyHash,claimId,documentId,state,artifactId,requestHash]);
  if (!rows.length) throw fail(409,'The original upload intent belongs to a different context.');
  return rows[0].id;
}

export async function sealFirstUpload(db, actor, document, keyHash, requestHash, fail) {
  const {rows} = await db.query(`SELECT id FROM document_version_metadata
    WHERE agency_id=$1 AND document_id=$2 AND document_revision=$3 AND is_current AND origin='write_observation'`,
    [actor.agencyId,document.id,document.version]);
  if (rows.length!==1) throw fail(409,'The captured document artifact could not be verified.');
  await retainFirstUploadOutcome(db,actor,{claimId:document.claimId,documentId:document.id,keyHash,state:'created',
    artifactId:rows[0].id,requestHash},fail);
}
