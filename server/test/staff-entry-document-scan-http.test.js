import test from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {createLocalPrivateStorageAdapter} from '../documents/private-storage.js';
import {assertOcsTestDatabaseUrl,localScannerDatabaseUrl} from '../db/local-config.js';
import {SCANNER_ACTOR_ID} from '../documents/scan-worker.js';
import {createStaffClaimsWorkspace} from '../../src/staff-claims-workspace.js';
import {admin} from './staff-shared-view-api-fixture.js';
import {claimCommandFixture} from './claim-command-write-fixture.js';
import {rejectionMarker,scanStaffEntryFixture} from './staff-entry-document-scan-fixture.js';

for (const outcome of ['clean','rejected']) test('private '+outcome+' scan uses uploaded bytes and current Staff read permissions',async t=>{
  const {h,claimId}=await claimCommandFixture(t);
  const agencyId=h.agency;
  const login=assertOcsTestDatabaseUrl(localScannerDatabaseUrl(),'ocs_scanner').username;
  await admin.query('INSERT INTO document_scan_worker_identities(agency_id,db_role,worker_actor_id) VALUES ($1,$2,$3)',[agencyId,login,SCANNER_ACTOR_ID]);
  h.setActor(h.actors['admin-a']);
  const origin='http://127.0.0.1:'+h.app.server.address().port;
  const client=createStaffClaimsWorkspace({agencyId,fetchImpl:(path,opts)=>fetch(origin+path,opts)});
  const bytes=Buffer.from('%PDF-1.4\n'+(outcome==='clean'?'Synthetic clean fixture':rejectionMarker)+'\n%%EOF\n');
  const file=new File([bytes],'synthetic-'+outcome+'.pdf',{type:'application/pdf'});
  const row=await client.createClaimDocument(claimId,{fileName:file.name,mediaType:file.type,byteSize:file.size,documentType:'other',classification:'internal'});
  const receipt=await client.uploadClaimDocumentContent(claimId,row.id,file,randomUUID(),null,row);
  assert.equal(receipt.scanStatus,'pending');
  const path=origin+'/v1/claims/'+claimId+'/documents/'+row.id+'/content';
  assert.equal((await fetch(path)).status,404);
  await scanStaffEntryFixture({admin,agencyId,documentId:row.id,privateStorageAdapter:createLocalPrivateStorageAdapter({root:process.env.OCS_LOCAL_DOCUMENT_ROOT}),
    expectedBytes:bytes,expectedOutcome:outcome});
  const current=await client.readClaimDocument(claimId,row.id);
  assert.equal(current.scanStatus,outcome);
  const response=await fetch(path);
  if(outcome==='clean') {assert.equal(response.status,200);assert.deepEqual(Buffer.from(await response.arrayBuffer()),bytes);}
  else assert.equal(response.status,404);
  await admin.query("UPDATE agency_role_capabilities SET capabilities=ARRAY['claims.read'],version=version+1 WHERE agency_id=$1 AND role='adjuster'",[agencyId]);
  h.setActor(h.actors['adjuster-a']);
  assert.equal((await fetch(path)).status,403);
});
