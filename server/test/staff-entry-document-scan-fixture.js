import assert from 'node:assert/strict';
import {createHash,randomUUID} from 'node:crypto';
import pg from 'pg';
import {assertOcsTestDatabaseUrl, localScannerDatabaseUrl} from '../db/local-config.js';
import {createDocumentScanWorker,SCANNER_ACTOR_ID} from '../documents/scan-worker.js';
import {readPrivateStorageObjectVerified} from '../documents/private-storage.js';

export const rejectionMarker = 'OCS_SYNTHETIC_SCAN_REJECT';
async function verifyOtherAgency(admin,options,agencyId,login) {
  const otherAgencyId=randomUUID();
  assert.notEqual(otherAgencyId,agencyId);
  const otherWorker=createDocumentScanWorker({...options,agencyId:otherAgencyId});
  await admin.query("INSERT INTO agencies(id,display_name,status) VALUES($1,'Synthetic scan neighbor','active')",[otherAgencyId]);
  try {
    await assert.rejects(otherWorker.processOne(),{code:'42501'});
    await admin.query('INSERT INTO document_scan_worker_identities(agency_id,db_role,worker_actor_id) VALUES($1,$2,$3)',
      [otherAgencyId,login,SCANNER_ACTOR_ID]);
    assert.deepEqual(await otherWorker.processOne(),{status:'idle'});
  } finally {
    await admin.query('DELETE FROM document_scan_worker_identities WHERE agency_id=$1 AND db_role=$2 AND worker_actor_id=$3',
      [otherAgencyId,login,SCANNER_ACTOR_ID]);
    await admin.query('DELETE FROM agencies WHERE id=$1',[otherAgencyId]);
  }
}


// Only the antivirus decision is synthetic. The queue, scanner role, private object,
// fenced transition and artifact-bound result all use their normal implementations.
export async function scanStaffEntryFixture({admin, agencyId, documentId, privateStorageAdapter, expectedBytes, expectedOutcome, classification = 'internal'}) {
  const url = assertOcsTestDatabaseUrl(localScannerDatabaseUrl(),'ocs_scanner');
  const pool = new pg.Pool({connectionString:url.href,max:1});
  const digest = createHash('sha256').update(expectedBytes).digest('hex');
  let engineReads = 0;
  const scan = async ({storageKey,expectedSha256,expectedSize}) => {
    assert.equal(storageKey,agencyId+'/'+documentId+'/'+digest+'.quarantine');
    assert.equal(expectedSha256,digest);
    const bytes = await readPrivateStorageObjectVerified({adapter:privateStorageAdapter,storageKey,expectedSha256,expectedSize});
    try {
      assert.deepEqual(bytes,expectedBytes);
      engineReads++;
      return bytes.includes(rejectionMarker) ? {status:'rejected',reason:'malware_detected'} : {status:'clean',reason:'scanner_clean'};
    } finally {bytes.fill(0);}
  };
  try {
    const options = {pool,documentId,privateStorageAdapter,scan};
    await verifyOtherAgency(admin,options,agencyId,url.username);
    assert.equal(engineReads,0);
    const worker = createDocumentScanWorker({...options,agencyId});
    assert.deepEqual(await worker.processOne(),{status:expectedOutcome});
    assert.deepEqual(await worker.processOne(),{status:'idle'});
    assert.equal(engineReads,1);
    const {rows} = await admin.query(`SELECT r.outcome,v.content_sha256,d.status,d.scan_status,d.visibility,d.classification,d.policyholder_id
      FROM document_version_scan_results r JOIN document_versions v ON (v.agency_id,v.id)=(r.agency_id,r.artifact_id)
      JOIN documents d ON (d.agency_id,d.id)=(v.agency_id,v.document_id)
      WHERE r.agency_id=$1 AND r.document_id=$2 AND d.id=$2`,[agencyId,documentId]);
    assert.deepEqual(rows,[{outcome:expectedOutcome,content_sha256:digest,status:expectedOutcome==='clean'?'available_internal':'quarantined',
      scan_status:expectedOutcome,visibility:'internal',classification,policyholder_id:null}]);
  } finally {await pool.end();}
}
