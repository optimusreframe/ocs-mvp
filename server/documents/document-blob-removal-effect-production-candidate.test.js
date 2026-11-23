import test from 'node:test';
import assert from 'node:assert/strict';
import { generateKeyPairSync, randomUUID, sign } from 'node:crypto';
import { assertVerifiedTenantWorkerMatches, verifyTenantDeploymentManifestEnvelope } from '../tenant-deployment-manifest.js';
import { prepareProductionDocumentBlobRetentionWorker } from './document-blob-removal-effect-production-candidate.js';

import {agencyId,workerActorId,signedContext,storageAdapter,databaseFixture} from './document-family-job-candidate-test-fixture.js';

test('production candidate binds signed v7 worker slot, tenant storage, and the dedicated database identity',async()=>{
  const {context,manifest}=signedContext();const {database,calls}=databaseFixture();let closed=0;
  const prepared=await prepareProductionDocumentBlobRetentionWorker({context,database,databaseResourceId:'db:agency-a',storageAdapter:storageAdapter(),close:async()=>{closed+=1;}});
  assert.equal(prepared.kind,'ocs-document-blob-retention-worker-candidate');
  assert.equal(prepared.runtime,'production');
  assert.equal(prepared.workerKind,'document-blob-retention');
  assert.deepEqual(calls.map(({sql})=>sql),['CONNECT','BEGIN READ ONLY','SET LOCAL ROLE ocs_document_blob_retention_worker',
    "SELECT set_config('ocs.agency_id',$1,true),set_config('ocs.actor_id',$2,true)",
    'SELECT app_document_blob_retention_worker_runtime_database_matches($1,$2) AS matches','COMMIT','RELEASE']);
  assert.deepEqual(calls[3].values,[agencyId,workerActorId]);
  assert.deepEqual(calls[4].values,[agencyId,manifest.resourceBindings.database]);
  const controller=new AbortController();controller.abort();
  assert.deepEqual(await prepared.run({signal:controller.signal}),{status:'stopped',processed:0});
  await prepared.close();await prepared.close();assert.equal(closed,1,'resource cleanup is idempotent');
});

test('production candidate rejects a local, foreign, unsigned, or unbound composition before database access',async()=>{
  const valid=signedContext();
  const cases=[
    ['local runtime',{...valid.context,runtime:'local-development'},'db:agency-a',storageAdapter()],
    ['wrong worker kind',{...valid.context,workerKind:'document-scanner'},'db:agency-a',storageAdapter()],
    ['wrong runtime ID',{...valid.context,workerRuntimeId:randomUUID()},'db:agency-a',storageAdapter()],
    ['wrong release',{...valid.context,releaseId:'other-release'},'db:agency-a',storageAdapter()],
    ['foreign database','context','db:other-agency',storageAdapter()],
    ['foreign storage','context','db:agency-a',storageAdapter('objects:other-agency')],
    ['storage without durable receipts','context','db:agency-a',Object.freeze({...storageAdapter(),retentionCapabilities:Object.freeze({scope:'tenant-private',versionedConditionalDelete:true,durableRemovalReceipts:false,abortSignal:true})})],
  ];
  for(const [name,contextOrKey,databaseResourceId,adapter] of cases){
    const context=contextOrKey==='context'?valid.context:contextOrKey;
    const {database,calls}=databaseFixture();let closed=0;
    await assert.rejects(prepareProductionDocumentBlobRetentionWorker({context,database,databaseResourceId,storageAdapter:adapter,close:async()=>{closed+=1;}}),/Production document blob retention resources are invalid or unavailable\./,name);
    assert.equal(calls.length,0,`${name} is rejected before PostgreSQL connection`);
    assert.equal(closed,1,`${name} closes its injected resources`);
  }
  const {context:validContext}=signedContext();const wrongKindContext={...validContext,workerRuntimeId:randomUUID()};
  const {database,calls}=databaseFixture();
  await assert.rejects(prepareProductionDocumentBlobRetentionWorker({context:wrongKindContext,database,databaseResourceId:'db:agency-a',storageAdapter:storageAdapter(),close:async()=>{}}));
  assert.equal(calls.length,0,'a signed but mismatched v7 runtime slot is rejected before DB connection');
});

test('production candidate rejects inactive or mismatched PostgreSQL identity and remains unregistered',async()=>{
  const {context}=signedContext();const {database,calls}=databaseFixture({matches:false});let closed=0;
  await assert.rejects(prepareProductionDocumentBlobRetentionWorker({context,database,databaseResourceId:'db:agency-a',storageAdapter:storageAdapter(),close:async()=>{closed+=1;}}),/Production document blob retention resources are invalid or unavailable\./);
  assert.equal(calls.at(-1).sql,'RELEASE');assert.equal(closed,1);
});

test('production candidate denies new work once cleanup starts, including after a failed close',async()=>{
  const {context}=signedContext();const {database,calls}=databaseFixture();
  let attempts=0,finishClose;
  const prepared=await prepareProductionDocumentBlobRetentionWorker({context,database,databaseResourceId:'db:agency-a',storageAdapter:storageAdapter(),
    close:()=>{attempts+=1;return new Promise((resolve,reject)=>{finishClose=attempts===1?()=>reject(new Error('synthetic cleanup failure')):resolve;});}});
  const controller=new AbortController();controller.abort();
  const before=calls.length;
  const closing=prepared.close();
  await assert.rejects(prepared.run({signal:controller.signal}),/resources are invalid/);
  await assert.rejects(prepared.processOne(),/resources are invalid/);
  await assert.rejects(prepared.readFamilyInventory({documentId:agencyId}),/resources are invalid/);
  await assert.rejects(prepared.proposeFamilyRetention({documentId:agencyId}),/resources are invalid/);
  await assert.rejects(prepared.persistFamilyRetentionProposal({}),/resources are invalid/);
  await assert.rejects(prepared.readFamilyRetentionProposal({}),/resources are invalid/);
  finishClose();await assert.rejects(closing,/synthetic cleanup failure/);
  await assert.rejects(prepared.processOne(),/resources are invalid/);
  await assert.rejects(prepared.readFamilyInventory({documentId:agencyId}),/resources are invalid/);
  await assert.rejects(prepared.proposeFamilyRetention({documentId:agencyId}),/resources are invalid/);
  await assert.rejects(prepared.persistFamilyRetentionProposal({}),/resources are invalid/);
  await assert.rejects(prepared.readFamilyRetentionProposal({}),/resources are invalid/);
  const retried=prepared.close();await Promise.resolve();finishClose();await retried;
  await prepared.close();
  await assert.rejects(prepared.processOne(),/resources are invalid/);
  await assert.rejects(prepared.readFamilyInventory({documentId:agencyId}),/resources are invalid/);
  await assert.rejects(prepared.proposeFamilyRetention({documentId:agencyId}),/resources are invalid/);
  await assert.rejects(prepared.persistFamilyRetentionProposal({}),/resources are invalid/);
  await assert.rejects(prepared.readFamilyRetentionProposal({}),/resources are invalid/);
  await assert.rejects(prepared.run({signal:controller.signal}),/resources are invalid/);
  assert.equal(attempts,2,'failed cleanup remains retryable, successful cleanup is idempotent');
  assert.equal(calls.length,before,'denied work cannot reconnect after shutdown begins');
});

test('production candidate requires an explicit AbortSignal before running the worker loop',async()=>{
  const {context}=signedContext();const {database,calls}=databaseFixture();
  const prepared=await prepareProductionDocumentBlobRetentionWorker({context,database,databaseResourceId:'db:agency-a',storageAdapter:storageAdapter(),close:async()=>{}});
  const before=calls.length;
  await assert.rejects(prepared.run(),/resources are invalid/);
  await assert.rejects(prepared.run({signal:{aborted:true}}),/resources are invalid/);
  await assert.rejects(prepared.processOne({signal:{aborted:true}}),/resources are invalid/);
  assert.equal(calls.length,before,'a forged cancellation signal cannot start polling');
  await prepared.close();
});

function familySnapshot(documentId){return{agencyId,documentId,coverage:'observed_only',retentionClock:'unverified',storageInspection:'not_performed',metadataDisposition:'review_required',executionAllowed:false,observations:[],objects:[]};}
test('signed candidate exposes the private family reader with pinned tenant/actor and no storage calls',async()=>{const {context}=signedContext(),documentId=randomUUID(),{database,calls}=databaseFixture({inventory:familySnapshot(documentId)});let effects=0;const adapter=Object.freeze({...storageAdapter(),async inspect(){effects++;},async removeIfUnchanged(){effects++;},async getRemovalReceipt(){effects++;}}),prepared=await prepareProductionDocumentBlobRetentionWorker({context,database,databaseResourceId:'db:agency-a',storageAdapter:adapter,close:async()=>{}});const before=calls.length;await assert.rejects(prepared.readFamilyInventory({documentId:'bad'}),TypeError);assert.equal(calls.length,before);const r=await prepared.readFamilyInventory({documentId,limit:3,agencyId:randomUUID(),workerActorId:randomUUID()});assert.equal(r.inventory.agencyId,agencyId);assert.equal(r.private,true);assert.equal(r.executionAllowed,false);assert.deepEqual(calls.find(c=>c.sql.includes('app_read_document_family_retention_inventory')).values,[agencyId,documentId,3]);assert.deepEqual(calls.filter(c=>c.sql.startsWith('SELECT set_config')).at(-1).values,[agencyId,workerActorId]);assert.equal(effects,0);await prepared.close()});
test('candidate withholds a family snapshot if cleanup starts while its private read is pending',async()=>{const {context}=signedContext(),documentId=randomUUID();let entered,release;const ready=new Promise(r=>entered=r),gate=new Promise(r=>release=r),{database}=databaseFixture({inventory:familySnapshot(documentId),inventoryGate:async()=>{entered();await gate}}),prepared=await prepareProductionDocumentBlobRetentionWorker({context,database,databaseResourceId:'db:agency-a',storageAdapter:storageAdapter(),close:async()=>{}});const reading=prepared.readFamilyInventory({documentId});await ready;await prepared.close();release();await assert.rejects(reading,/resources are invalid/)});

test('candidate proposal binds tenant/actor and rejects invalid inspection budget before connecting',async()=>{const {context}=signedContext(),documentId=randomUUID(),inventory={...familySnapshot(documentId),documentVersion:1,visibilityRevision:1,status:'archived',visibility:'internal',archiveEvidence:{retentionStartApproved:false,retentionStartAt:null},policy:null,activeHolds:{}},{database,calls}=databaseFixture({inventory});let close=0;const prepared=await prepareProductionDocumentBlobRetentionWorker({context,database,databaseResourceId:'db:agency-a',storageAdapter:storageAdapter(),close:async()=>close++});const result=await prepared.proposeFamilyRetention({documentId,agencyId:randomUUID(),workerActorId:randomUUID()});assert.equal(result.status,'no_objects');assert.equal(result.agencyId,agencyId);assert.equal(result.executionAllowed,false);const queries=calls.filter(c=>c.sql.includes('app_read_document_family_retention_inventory'));assert.equal(queries.length,2);assert.ok(queries.every(c=>c.values[0]===agencyId&&c.values[1]===documentId));await prepared.close();assert.equal(close,1);const bad=databaseFixture();await assert.rejects(prepareProductionDocumentBlobRetentionWorker({context,database:bad.database,databaseResourceId:'db:agency-a',storageAdapter:storageAdapter(),familyInspectionTimeoutMs:99,close:async()=>{}}),/resources are invalid/);assert.equal(bad.calls.length,0)});
test('candidate cleanup aborts pending inspection and withholds the family proposal before another DB read',async()=>{const {context}=signedContext(),documentId=randomUUID(),artifactId=randomUUID(),key=agencyId+'/'+documentId+'/'+'a'.repeat(64)+'.quarantine',inventory={...familySnapshot(documentId),documentVersion:1,visibilityRevision:1,status:'archived',visibility:'internal',archiveEvidence:{retentionStartApproved:false,retentionStartAt:null},observations:[{artifactId,storageKey:key}],objects:[{storageKey:key,contentSha256:'a'.repeat(64),byteSize:37,identityConflict:false,locatorSupported:true,hasCurrentReference:true,artifactIds:[artifactId],foreignCurrentDocumentCount:0,foreignVersionObservationCount:0,foreignExportCount:0}]},{database,calls}=databaseFixture({inventory});let entered,observed;const ready=new Promise(r=>entered=r),adapter=Object.freeze({...storageAdapter(),async inspect(_,{signal}){observed=signal;entered();return new Promise((_,reject)=>signal.addEventListener('abort',()=>reject(Error('PRIVATE inspection interrupted')),{once:true}))}}),prepared=await prepareProductionDocumentBlobRetentionWorker({context,database,databaseResourceId:'db:agency-a',storageAdapter:adapter,close:async()=>{}});const proposing=prepared.proposeFamilyRetention({documentId});await ready;await prepared.close();assert.equal(observed.aborted,true);await assert.rejects(proposing,e=>!e.message.includes('PRIVATE'));assert.equal(calls.filter(c=>c.sql.includes('app_read_document_family_retention_inventory')).length,1)});

test('candidate durable evidence fixes tenant and actor, withholds reads when shutdown races query',async()=>{const {context}=signedContext(),documentId=randomUUID(),proposalId=randomUUID(),{database,calls}=databaseFixture(),prepared=await prepareProductionDocumentBlobRetentionWorker({context,database,databaseResourceId:'db:agency-a',storageAdapter:storageAdapter(),close:async()=>{}});assert.equal(await prepared.readFamilyRetentionProposal({documentId,proposalId,agencyId:randomUUID(),workerActorId:randomUUID()}),null);assert.deepEqual(calls.find(c=>c.sql.includes('app_read_document_family_proposal')).values,[agencyId,documentId,proposalId]);await prepared.close();let enter,release;const ready=new Promise(r=>enter=r),gate=new Promise(r=>release=r),late=databaseFixture({evidenceGate:async()=>{enter();await gate}}),other=await prepareProductionDocumentBlobRetentionWorker({context,database:late.database,databaseResourceId:'db:agency-a',storageAdapter:storageAdapter(),close:async()=>{}}),pending=other.readFamilyRetentionProposal({documentId,proposalId});await ready;await other.close();release();await assert.rejects(pending,e=>e.code==='DOCUMENT_FAMILY_EVIDENCE_CONTEXT_CHANGED');assert.ok(!late.calls.slice(-2).some(c=>c.sql==='COMMIT'))});
