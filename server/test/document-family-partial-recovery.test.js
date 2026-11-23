import './family-dedicated-test-database.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import pg from 'pg';
import {admin} from './staff-shared-view-api-fixture.js';
import {claimCommandFixture} from './claim-command-write-fixture.js';
import {familyCandidateFixture} from './document-family-job-candidate-fixture.js';
import {realControlPlaneFixture} from './family-real-control-plane-fixture.js';
import {runPrivateDocumentFamilyControlPlaneWorker as run} from '../documents/document-family-control-plane-run.js';

// Checkpoint transport cuts, not a process crash or a durable external storage provider.
test('Native partial family recovery preserves prior effect with real SQL leases and durable cursor', async t => {
 const marker=(await admin.query('SELECT agency_id FROM ocs_runtime_identity')).rows[0];
 const base=await claimCommandFixture(t,'transition',{existingAgencyId:marker?.agency_id??null});
 for(const cut of ['before_commit','after_commit']) await t.test(cut,async t=>{
  const f=await familyCandidateFixture(t,{baseFixture:base,deferPrepare:true,ttlMs:10000,heartbeatMs:1500});
  const cp=await realControlPlaneFixture(t,f.config.context.tenantDeployment.manifest);
  let armed=false,injected=false,observed=0;
  const faulty={async connect(){const db=await f.config.database.connect();return{
   async query(sql,args){
    const result=await db.query(sql,args);
    if(sql.includes('app_save_document_family_checkpoint')){
     armed=true;
     if(cut==='before_commit'&&!injected){injected=true;throw Error('PRIVATE synthetic checkpoint precommit cut');}
    }
    if(sql==='COMMIT'&&armed&&!injected){injected=true;throw Error('PRIVATE synthetic checkpoint commit ACK lost');}
    return result;
   },release:destroy=>db.release(destroy),
  };}};
  const config={context:cp.context,controlPlaneRepository:cp.repo,tenantPool:faulty,
   databaseResourceId:f.config.databaseResourceId,storageAdapter:f.adapter,time:f.config.time,
   closeTenantResources:f.config.close,mode:'execute',signal:new AbortController().signal,
   operationTimeoutMs:10000,batchTimeoutMs:12000,drainTimeoutMs:1000,pageSize:1,
   checkpointTimeoutMs:2000,startupTimeoutMs:2000,shutdownTimeoutMs:2000,
   limit:1,maxObjects:1,batchIntervalMs:100,maxBatches:1,onResult:()=>{observed++;},
  };
  const head=async()=>(await admin.query('SELECT * FROM document_family_worker_checkpoints WHERE agency_id=$1 AND deployment_id=$2 ORDER BY revision',[f.agency,cp.manifest.deploymentId])).rows;
  const auditCount=async()=>(await admin.query("SELECT count(*)::int n FROM audit_events WHERE agency_id=$1 AND event_type='document.family_checkpoint.saved'",[f.agency])).rows[0].n;
  const auditBefore=await auditCount();
  const before=await f.repo.read({reservationId:f.request.reservationId});
  const journal=()=>f.journal.journal({reservationId:f.request.reservationId,consumeEventId:before.reservation.lastEvent.id});
  await assert.rejects(run(config),e=>e.code==='DOCUMENT_FAMILY_CONTROL_PLANE_UNAVAILABLE'&&!e.message.includes('PRIVATE'));
  assert.equal(injected,true);assert.equal(observed,0);assert.equal(f.closed(),1);
  assert.equal(f.io.remove,1);
  const partial=await f.repo.read({reservationId:f.request.reservationId});
  assert.equal(partial.completion,null);assert.equal(partial.reservation.state,'consumed');
  const savedJournal=await journal();
  assert.equal(savedJournal.items.length,1);
  assert.equal(savedJournal.items[0].state,'receipt_observed');
  const oldIntent=savedJournal.items[0];
  const oldHead=await head();assert.equal(oldHead.length,cut==='after_commit'?1:0);
  assert.equal(await auditCount()-auditBefore,oldHead.length);
  const firstEvents=await cp.events();
  assert.equal(firstEvents[0].event_type,'acquired');assert.equal(firstEvents.at(-1).event_type,'released');
  const pool=new pg.Pool({connectionString:process.env.OCS_DOCUMENT_BLOB_RETENTION_WORKER_TEST_DATABASE_URL,max:2});
  let closed=0;const stop=new AbortController();
  t.after(async()=>{if(!closed){await pool.end();closed++;}});
  const second=await run({...config,tenantPool:pool,closeTenantResources:async()=>{await pool.end();closed++;},
   signal:stop.signal,maxBatches:12,onResult:batch=>{if(batch.items.some(x=>x.status==='known_receipts_complete'))stop.abort();},
  });
  assert.equal(second.leaseReleased,true);assert.equal(closed,1);assert.equal(f.io.remove,2);
  const completed=await f.repo.read({reservationId:f.request.reservationId});
  assert.equal(completed.completion.coverage.complete,true);
  assert.deepEqual(completed.reservation,partial.reservation);
  const finalJournal=await journal();assert.equal(finalJournal.items.length,2);
  assert.deepEqual(finalJournal.items.find(x=>x.id===oldIntent.id),oldIntent);
  assert.equal(new Set(finalJournal.items.map(x=>x.storageKey)).size,2);
  const rows=await head();assert.equal(await auditCount()-auditBefore,rows.length);
  assert.deepEqual(rows.slice(0,oldHead.length),oldHead);
  const allEvents=await cp.events(),newEvents=allEvents.slice(firstEvents.length);
  assert.equal(newEvents[0].event_type,'acquired');assert.equal(Number(newEvents[0].generation),1);
  assert.notEqual(newEvents[0].lease_id,firstEvents[0].lease_id);
  assert.equal(newEvents.at(-1).event_type,'released');
  assert.equal(rows.at(-1).lease_id,newEvents[0].lease_id);
 });
});
