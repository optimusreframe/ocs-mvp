import { test } from 'node:test';import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { readVerifiedPrivateStorageObject, createLocalPrivateStorageAdapter } from '../documents/private-storage.js';
import { readdir } from 'node:fs/promises';
import { createClaimExportWorker } from '../exports/claim-export-worker-core.js';
import { fixture, pool, admin } from './staff-shared-view-api-fixture.js';
import { buildApp } from '../app.js';

async function setup(t, role = 'admin-a') {
  const h = await fixture(t, { seedViews: false }), actor = h.actors[role];
  if(role!=='admin-a')await admin.query("UPDATE agency_role_capabilities SET capabilities=ARRAY['clients.read','claims.read','documents.read','documents.write','documents.templates.manage'],version=version+1 WHERE agency_id=$1 AND role=$2",[h.agency,actor.role]);
  const client = randomUUID(), property = randomUUID(), workflow = randomUUID(), claim = randomUUID();
  await admin.query("INSERT INTO clients(id,agency_id,display_name,status,created_by) VALUES($1,$2,'T2117 Synthetic Client','active',$3)",[client,h.agency,actor.id]);
  await admin.query("INSERT INTO properties(id,agency_id,client_id,address_line1,city,region,postal_code,status) VALUES($1,$2,$3,'100 Synthetic Way','Orlando','FL','32801','active')",[property,h.agency,client]);
  await admin.query(`INSERT INTO claim_workflows(id,agency_id,version,status,initial_stage,stages,transitions) VALUES($1,$2,1,'published','intake','[{"key":"intake"}]','[]')`,[workflow,h.agency]);
  await admin.query("INSERT INTO claims(id,agency_id,client_id,property_id,claim_number,loss_type,loss_date,region,stage,status,workflow_id,workflow_version,created_by) VALUES($1,$2,$3,$4,$5,'water','2026-11-15','FL','intake','open',$6,1,$7)",[claim,h.agency,client,property,'T2117-'+claim,workflow,actor.id]);
  let fault = null, fired = 0;
  const observed = { async connect() { const db = await pool.connect();let affected = false;return { async query(...args) {
    const sql = args[0];if (typeof sql === 'string' && (sql.startsWith('INSERT INTO documents(') || sql.startsWith('UPDATE documents SET byte_size') || sql.startsWith('INSERT INTO claim_exports('))) affected = true;
    if (affected && fault === 'rollback' && sql === 'ROLLBACK') { fault = null;fired++;throw Error('Synthetic rollback acknowledgement lost'); }
    const result = await db.query(...args);
    if (affected && fault === 'commit' && sql === 'COMMIT') { fault = null;fired++;throw Error('Synthetic COMMIT acknowledgement lost after real commit'); }
    if (affected && (fault === 'before' || fault === 'rollback') && sql.startsWith('INSERT INTO idempotency_records(')) { if (fault === 'before') { fault = null;fired++; }throw Error('Synthetic failure before commit'); }
    return result;
  },release: destroy => db.release(destroy) }; } };
  const app = await buildApp({ pool: observed, resolveActor: () => actor, documentRoot: process.env.OCS_LOCAL_DOCUMENT_ROOT, globalRateLimitMax: 10000 });t.after(() => app.close());
  const template = randomUUID();await admin.query("INSERT INTO agency_document_template_drafts(id,agency_id,name,document_type,content,created_by,updated_by) VALUES($1,$2,'T2117 Synthetic template','estimate','Synthetic {{claim.number}}',$3,$3)",[template,h.agency,actor.id]);
  const path = `/v1/claims/${claim}/document-template-artifacts/${template}`, key = randomUUID();
  const generate = () => app.inject({ method: 'POST', url: path, headers: { 'if-match': '"1"', 'idempotency-key': key }, payload: { claimVersion: 1 } });
  const documents = async () => (await admin.query('SELECT * FROM documents WHERE agency_id=$1',[h.agency])).rows;
  return { h,actor,app,client,claim,template,key,generate,documents,setFault: value => { fault = value; },get fired() { return fired; } };
}

test('Claim template COMMIT ACK loss keeps the committed private PDF and exact replay', async t => {
  const f = await setup(t);f.setFault('commit');const failed = await f.generate();assert.equal(failed.statusCode,500);assert.equal(f.fired,1);
  const rows = await f.documents();assert.equal(rows.length,1);const row = rows[0];
  const bytes = await readVerifiedPrivateStorageObject({ root: process.env.OCS_LOCAL_DOCUMENT_ROOT, storageKey: row.storage_key, expectedSha256: row.content_sha256, expectedSize: Number(row.byte_size) });assert(bytes.subarray(0,5).toString() === '%PDF-');
  const replay = await f.generate();assert.equal(replay.statusCode,201,replay.body);assert.equal(replay.json().id,row.id);assert.equal((await f.documents()).length,1);
});

async function binaryCase(f, kind) {
  const key=randomUUID(),bytes=Buffer.from('%PDF-1.4\nT2117 Synthetic opaque upload fixture.\n'),headers={'idempotency-key':key,'content-type':'application/octet-stream','x-ocs-file-media-type':'application/pdf'};
  let url;const payload=bytes;
  if(kind==='template')return{send:f.generate,table:'documents'};
  if(kind==='export')return{send:()=>f.app.inject({method:'POST',url:'/v1/exports/claims',headers:{'idempotency-key':key},payload:{claimId:f.claim}}),table:'claim_exports'};
  if(kind==='policy-upload'){url=`/v1/clients/${f.client}/policy-documents/upload`;headers['x-ocs-file-name']='synthetic.pdf';}
  else{
    const policy=kind==='policy-content';const create=await f.app.inject({method:'POST',url:policy?`/v1/clients/${f.client}/policy-documents`:`/v1/claims/${f.claim}/documents`,headers:{'idempotency-key':randomUUID()},payload:policy?{fileName:'synthetic.pdf',mediaType:'application/pdf'}:{fileName:'synthetic.pdf',mediaType:'application/pdf',documentType:'estimate',classification:'internal'}});assert.equal(create.statusCode,201,create.body);
    url=(policy?`/v1/clients/${f.client}/policy-documents`:`/v1/claims/${f.claim}/documents`)+`/${create.json().id}/content`;
  }
  return{send:()=>f.app.inject({method:'POST',url,headers,payload}),table:'documents'};
}
const ownedFiles=async agency=>(await readdir(process.env.OCS_LOCAL_DOCUMENT_ROOT,{recursive:true})).filter(name=>name.startsWith(agency+'/')&&/\.(quarantine|csv)$/.test(name));
async function committedRows(f,table){return(await admin.query(`SELECT * FROM ${table} WHERE agency_id=$1 AND storage_key IS NOT NULL`,[f.h.agency])).rows}
async function businessFacts(f){const result={};for(const table of['documents','document_template_artifact_sources','claim_template_artifact_receipts','claim_exports','idempotency_records'])result[table]=(await admin.query(`SELECT to_jsonb(t) row FROM ${table} t WHERE agency_id=$1 ORDER BY to_jsonb(t)::text`,[f.h.agency])).rows;result.audit=(await admin.query("SELECT to_jsonb(t) row FROM audit_events t WHERE agency_id=$1 AND result='success' ORDER BY to_jsonb(t)::text",[f.h.agency])).rows;return result}

for(const kind of['template','export','policy-upload','policy-content','claim-content'])for(const mode of['commit','before','rollback']){
  if(kind==='template'&&mode==='commit')continue;
  test(`${kind} ${mode} fault preserves uncertain bytes and cleans only confirmed precommit rollback`,async t=>{
    const f=await setup(t),operation=await binaryCase(f,kind);f.setFault(mode);const response=await operation.send();assert.equal(response.statusCode,500,response.body);assert.equal(f.fired,1);
    const rows=await committedRows(f,operation.table),files=await ownedFiles(f.h.agency);
    if(mode==='commit'){
      assert.equal(rows.length,1);assert.equal(files.length,1);const row=rows[0];await readVerifiedPrivateStorageObject({root:process.env.OCS_LOCAL_DOCUMENT_ROOT,storageKey:row.storage_key,expectedSha256:row.content_sha256,expectedSize:Number(row.byte_size)});
      const before=await businessFacts(f),replay=await operation.send();assert.equal(replay.statusCode,201,replay.body);assert.equal(replay.json().id,row.id);assert.deepEqual(await businessFacts(f),before);
    }else{
      assert.equal(rows.length,0);assert.equal(files.length,mode==='before'?0:1);
      const retry=await operation.send();assert.equal(retry.statusCode,201,retry.body);assert.equal((await committedRows(f,operation.table)).length,1);
    }
  });
}

test('current read revocation still denies committed template replay while retaining its private bytes',async t=>{
  const f=await setup(t,'adjuster-a');f.setFault('commit');assert.equal((await f.generate()).statusCode,500);const row=(await f.documents())[0];
  await admin.query("UPDATE agency_role_capabilities SET capabilities=ARRAY['clients.read','claims.read','documents.write','documents.templates.manage'],version=version+1 WHERE agency_id=$1 AND role='adjuster'",[f.h.agency]);
  const denied=await f.generate();assert.equal(denied.statusCode,403,denied.body);assert(!denied.body.includes(row.id));await readVerifiedPrivateStorageObject({root:process.env.OCS_LOCAL_DOCUMENT_ROOT,storageKey:row.storage_key,expectedSha256:row.content_sha256,expectedSize:Number(row.byte_size)});assert.equal((await f.documents()).length,1);
});

for(const mode of['commit','before'])test(`real export worker ${mode} fault keeps publication or rolls it back without corruption`,async t=>{
  const f=await setup(t),actor=randomUUID(),dbRole=(await admin.query('SELECT session_user role')).rows[0].role;
  await admin.query("INSERT INTO claim_export_worker_identities(agency_id,db_role,worker_actor_id,status) VALUES($1,$2,$3,'active')",[f.h.agency,dbRole,actor]);
  const queued=await f.app.inject({method:'POST',url:'/v1/exports/claims/jobs',headers:{'idempotency-key':randomUUID()},payload:{}});assert.equal(queued.statusCode,202,queued.body);let armed=true;
  const workerPool={async connect(){const db=await admin.connect();let publishing=false;return{async query(...args){const sql=args[0],result=await db.query(...args);if(sql.startsWith('SELECT * FROM app_finish_claim_export_job_fenced')){publishing=true;if(armed&&mode==='before'){armed=false;throw Error('Synthetic worker failure before COMMIT')}}if(publishing&&armed&&mode==='commit'&&sql==='COMMIT'){armed=false;throw Error('Synthetic worker ACK lost after real COMMIT')}return result},release:destroy=>db.release(destroy)}}};
  const worker=createClaimExportWorker({pool:workerPool,privateStorageAdapter:createLocalPrivateStorageAdapter({root:process.env.OCS_LOCAL_DOCUMENT_ROOT}),agencyId:f.h.agency,workerActorId:actor});
  const outcome=await worker.processOne();assert.equal(armed,false);const jobs=(await admin.query('SELECT status,export_id FROM claim_export_jobs WHERE agency_id=$1',[f.h.agency])).rows;
  const rows=await committedRows(f,'claim_exports');
  if(mode==='commit'){
    assert.equal(outcome.status,'interrupted');assert.equal(jobs[0].status,'ready');assert.equal(rows.length,1);assert.equal(jobs[0].export_id,rows[0].id);
    await readVerifiedPrivateStorageObject({root:process.env.OCS_LOCAL_DOCUMENT_ROOT,storageKey:rows[0].storage_key,expectedSha256:rows[0].content_sha256,expectedSize:Number(rows[0].byte_size)});assert.equal((await worker.processOne()).status,'idle');
  }else{assert.equal(outcome.status,'queued');assert.equal(rows.length,0);assert.equal((await ownedFiles(f.h.agency)).length,0);assert.equal(jobs[0].export_id,null)}
});
