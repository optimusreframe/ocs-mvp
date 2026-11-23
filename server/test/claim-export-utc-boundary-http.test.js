import test from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {mkdtemp,rm,stat,writeFile,mkdir} from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import pg from 'pg';
import {claimCommandFixture} from './claim-command-write-fixture.js';
import {admin} from './staff-shared-view-api-fixture.js';
import {assertOcsTestDatabaseUrl,localAppDatabaseUrl,assertLoopbackDatabaseUrl} from '../db/local-config.js';
import {buildApp} from '../app.js';
import {createLocalPrivateStorageAdapter} from '../documents/private-storage.js';
import {createClaimExportWorker} from '../exports/claim-export-worker-core.js';
const filters={fromDate:'2026-01-01',toDate:'2026-01-31'};
async function setup(t,zone){
 const f=await claimCommandFixture(t),actor=f.h.actors['admin-a'],base=assertOcsTestDatabaseUrl(localAppDatabaseUrl(),'ocs_app');
 await admin.query("UPDATE claims SET claim_number='T2171-START',created_at='2026-01-01T00:00:00Z'::timestamptz,loss_date='2020-06-15' WHERE agency_id=$1 AND id=$2",[f.h.agency,f.claimId]);
 await admin.query("UPDATE claims SET claim_number='T2171-END',created_at='2026-01-31T23:59:59.999999Z'::timestamptz,region='GA',loss_type='wind',loss_date='2020-06-15' WHERE agency_id=$1 AND id=$2",[f.h.agency,f.otherClaimId]);
 const excluded=[];
 for(const[label,date,region,loss]of[['BEFORE','2025-12-31T23:59:59.999999Z','FL','fire'],['AFTER','2026-02-01T00:00:00Z','GA','wind']]){
  const id=randomUUID();excluded.push(id);await admin.query("INSERT INTO claims(id,agency_id,client_id,property_id,loss_type,loss_date,region,stage,status,workflow_id,workflow_version,created_by,created_at,claim_number) SELECT $1,agency_id,client_id,property_id,$2,loss_date,$3,stage,status,workflow_id,workflow_version,created_by,$4,$5 FROM claims WHERE agency_id=$6 AND id=$7",[id,loss,region,date,'T2171-'+label,f.h.agency,f.claimId]);
 }
 const root=await mkdtemp(path.join(os.tmpdir(),'ocs-t2171-export-')),storage=createLocalPrivateStorageAdapter({root}),pool=new pg.Pool({connectionString:base.href,options:'-c timezone='+zone,max:2}),proof={zone,root,scratchRemoved:false};
 const app=await buildApp({pool,resolveActor:()=>actor,privateStorageAdapter:storage,globalRateLimitMax:10000}),origin=await app.listen({host:'127.0.0.1',port:0});
 const zoneRow=(await pool.query('SHOW timezone')).rows[0];assert.equal(zoneRow.TimeZone,zone);proof.sessionTimezone=zoneRow.TimeZone;
 const request=async(method,route,body,key=randomUUID())=>{const r=await fetch(origin+route,{method,headers:{'idempotency-key':key,...(body?{'content-type':'application/json'}:{})},...(body?{body:JSON.stringify(body)}:{})});return{status:r.status,body:await r.json()}};
 t.after(async()=>{await app.close();await pool.end();await rm(root,{recursive:true,force:true});await assert.rejects(stat(root),{code:'ENOENT'});proof.scratchRemoved=true;if(process.env.OCS_T2171_EVIDENCE_DIR){await mkdir(process.env.OCS_T2171_EVIDENCE_DIR,{recursive:true});await writeFile(path.join(process.env.OCS_T2171_EVIDENCE_DIR,'boundary-'+zone.replaceAll('/','_')+'-'+proof.kind+'.json'),JSON.stringify(proof,null,2));}});
 const report=await request('GET','/v1/reports/claims/summary?'+new URLSearchParams(filters));assert.equal(report.status,200,JSON.stringify(report.body));assert.equal(report.body.totalCount,2);assert.equal(report.body.dateBasis,'created_at_utc');assert.deepEqual(report.body.regionCounts,[{region:'FL',count:1},{region:'GA',count:1}]);proof.report=report.body;proof.expectedIds=[f.claimId,f.otherClaimId].sort();proof.excludedIds=excluded.sort();
 async function verifyArtifact(exportId){const row=(await admin.query('SELECT claim_ids,row_count FROM claim_exports WHERE agency_id=$1 AND id=$2',[f.h.agency,exportId])).rows[0];proof.actualIds=[...row.claim_ids].sort();proof.rowCount=row.row_count;assert.equal(row.row_count,report.body.totalCount,'rowCount alone cannot prove the same source set');assert.deepEqual(proof.actualIds,proof.expectedIds,'UTC creation window must select exactly the same Claims in every PostgreSQL timezone');const response=await fetch(origin+'/v1/exports/'+exportId+'/content');const csv=await response.text();assert.equal(response.status,200,csv);assert.match(csv,/T2171-START/);assert.match(csv,/T2171-END/);assert.doesNotMatch(csv,/T2171-BEFORE|T2171-AFTER/);proof.downloadStatus=response.status;}
 return{f,actor,base,storage,pool,request,proof,verifyArtifact};
}
for(const zone of ['UTC','Pacific/Auckland','America/Los_Angeles']){
 test('synchronous private export uses the report UTC creation window in '+zone,async t=>{const x=await setup(t,zone);x.proof.kind='sync';const created=await x.request('POST','/v1/exports/claims',filters);assert.equal(created.status,201,JSON.stringify(created.body));await x.verifyArtifact(created.body.id);x.proof.pass=true;});
 test('dedicated queued export worker uses the report UTC creation window in '+zone,async t=>{
  const x=await setup(t,zone);x.proof.kind='queued';const url=assertLoopbackDatabaseUrl(process.env.OCS_CLAIM_EXPORT_WORKER_TEST_DATABASE_URL);assert.equal(url.hostname,x.base.hostname);assert.equal(url.port,x.base.port);assert.equal(url.pathname,x.base.pathname);assert.match(url.username,/^ocs_export_test_\d+_[a-f0-9]{8}$/);const workerPool=new pg.Pool({connectionString:url.href,options:'-c timezone='+zone,max:1});t.after(()=>workerPool.end());
  const workerActorId=randomUUID();await admin.query("INSERT INTO claim_export_worker_identities(agency_id,db_role,worker_actor_id,status) VALUES($1,$2,$3,'active')",[x.f.h.agency,url.username,workerActorId]);const job=await x.request('POST','/v1/exports/claims/jobs',filters);assert.equal(job.status,202,JSON.stringify(job.body));const worker=createClaimExportWorker({pool:workerPool,privateStorageAdapter:x.storage,agencyId:x.f.h.agency,workerActorId});const result=await worker.processOne();x.proof.workerResult=result;assert.equal(result.status,'ready',JSON.stringify(result));assert.equal(result.jobId,job.body.id);await x.verifyArtifact(result.exportId);x.proof.pass=true;
 });
}
test('queued publication rechecks the same UTC source set after changing timezone between read and finish',async t=>{
 const x=await setup(t,'UTC');x.proof.kind='queued-zone-switch';const url=assertLoopbackDatabaseUrl(process.env.OCS_CLAIM_EXPORT_WORKER_TEST_DATABASE_URL);assert.equal(url.hostname,x.base.hostname);assert.equal(url.port,x.base.port);assert.equal(url.pathname,x.base.pathname);assert.match(url.username,/^ocs_export_test_\d+_[a-f0-9]{8}$/);const realPool=new pg.Pool({connectionString:url.href,options:'-c timezone=UTC',max:1});t.after(()=>realPool.end());let switched=false;
 const observed={async connect(){const client=await realPool.connect();return{async query(sql,...args){if(sql.startsWith('SELECT * FROM app_finish_claim_export_job_fenced')){await client.query("SET LOCAL TIME ZONE 'Pacific/Auckland'");switched=true;}return client.query(sql,...args)},release(...args){return client.release(...args)}}}};
 const workerActorId=randomUUID();await admin.query("INSERT INTO claim_export_worker_identities(agency_id,db_role,worker_actor_id,status) VALUES($1,$2,$3,'active')",[x.f.h.agency,url.username,workerActorId]);const job=await x.request('POST','/v1/exports/claims/jobs',filters);assert.equal(job.status,202,JSON.stringify(job.body));const result=await createClaimExportWorker({pool:observed,privateStorageAdapter:x.storage,agencyId:x.f.h.agency,workerActorId}).processOne();x.proof.workerResult=result;x.proof.zoneSwitchedBeforePublication=switched;assert.equal(switched,true);assert.equal(result.status,'ready',JSON.stringify(result));assert.equal(result.jobId,job.body.id);await x.verifyArtifact(result.exportId);x.proof.pass=true;
});
