import { test } from 'node:test';
import {createHash,randomUUID} from 'node:crypto';
import assert from 'node:assert/strict';
import { fixture, admin } from './staff-shared-view-api-fixture.js';
import { seedClaimWizardSummaries } from './claimwizard-proposal-summary-fixture.js';

import { importReadFixture, syntheticImportRows } from './staff-import-center-api-fixture.js';
import { readProviderImportProposalSummaries } from '../imports/provider-import-review-repository.js';

import { providerExceptionFixture } from './provider-review-exception-fixture.js';

const summaries = '/v1/import-center/provider-sync-proposal-summaries';
const detailed = '/v1/import-center/provider-sync-proposals';

test('Provider sync proposal summaries return tenant-bound paginated metadata without private items over HTTP', async t => {
  const own = await fixture(t,{seedViews:false});
  const other = await fixture(t,{seedViews:false});
  const origins = new Map();
  for (const env of [own, other]) {
    env.setActor(env.actors['admin-a']);
    origins.set(env, await env.app.listen({host:'127.0.0.1',port:0}));
  }
  async function read(env, {path=summaries,source='ClaimWizard',cursor,limit=1}={}) {
    const url = new URL(path,origins.get(env));
    url.search = new URLSearchParams({source,limit,...(cursor?{cursor}:{})});
    env.queries.length = 0;
    const res = await fetch(url);
    return {status:res.status,cache:res.headers.get('cache-control'),body:await res.json(),sql:[...env.queries]};
  }
  const empty = await read(other);
  assert.equal(empty.status,200);
  assert.deepEqual(empty.body,{items:[],nextCursor:null});
  const seed = await seedClaimWizardSummaries(admin,own.agency,own.actors['admin-a'].id,2);
  const foreign = await seedClaimWizardSummaries(admin,other.agency,other.actors['admin-a'].id,2);
  const first = await read(own);
  assert.equal(first.status,200,JSON.stringify(first.body));
  assert.equal(first.cache,'private, no-store');
  assert.deepEqual(Object.keys(first.body).sort(),['items','nextCursor']);
  assert.equal(typeof first.body.nextCursor,'string');
  const {items:[current],nextCursor} = first.body;
  assert.equal(first.body.items.length,1);
  assert.deepEqual(current,{
    id:seed.ids[0],source:'ClaimWizard',checkpointVersion:3,snapshotGeneration:2,itemCount:1,
    status:'pending_review',createdAt:current.createdAt,
    conversion:{batchId:seed.batch,status:'draft',version:1,itemCount:1,updatedAt:current.conversion?.updatedAt,decidedAt:null},
  });
  assert.ok(Number.isFinite(Date.parse(current.createdAt)));
  assert.ok(Number.isFinite(Date.parse(current.conversion.updatedAt)));
  const second = await read(own,{cursor:nextCursor});
  assert.equal(second.status,200);
  assert.deepEqual(second.body,{items:[{id:seed.ids[1],source:'ClaimWizard',checkpointVersion:1,snapshotGeneration:1,
    itemCount:1,status:'stale',createdAt:second.body.items[0].createdAt,conversion:null}],nextCursor:null});
  for (const page of [first,second]) {
    const sql = page.sql.filter(q=>/provider_import_|import_batches/i.test(q)).join('\n');
    assert.match(sql,/provider_import_review_proposals/);
    assert.doesNotMatch(sql,/\b(items|payload_hash|page_key|request_hash|worker_runtime_id|provider_import_sync_checkpoints)\b|\bselect\s+(?:\w+\.)?\*/i);
    for (const privateValue of [seed.privateMarker,seed.worker,foreign.privateMarker,...foreign.ids]) {
      assert.equal(JSON.stringify(page.body).includes(privateValue),false);
    }
  }
  assert.equal((await read(other)).body.items[0].id,foreign.ids[0]);
  for (const [env,options] of [[other,{cursor:nextCursor}],[own,{source:'Airtable',cursor:nextCursor}],
    [own,{cursor:nextCursor,path:detailed}],[own,{cursor:'invalid'}],[own,{limit:101}]]) {
    assert.equal((await read(env,options)).status,400);
  }
  await admin.query("UPDATE import_batches SET status='cancelled',items='[]',version=version+1 WHERE agency_id=$1 AND id=$2",
    [own.agency,seed.batch]);
  const refreshed = (await read(own)).body.items[0];
  assert.equal(refreshed.conversion.status,'cancelled');
  assert.equal(refreshed.conversion.version,2);
  own.setActor(own.actors['adjuster-a']);
  const denied = await read(own);
  assert.equal(denied.status,403);
  assert.equal(denied.sql.some(q=>q.includes('provider_import_review_proposals')),false);
  own.setActor(own.actors['admin-a']);
  await admin.query("UPDATE import_batches SET source_mode='csv_upload' WHERE agency_id=$1 AND id=$2",[own.agency,seed.batch]);
  assert.equal((await read(own)).status,500,'a linked batch from another intake mode cannot appear as a provider conversion');
  await admin.query("UPDATE import_batches SET source_mode='provider_sync_review' WHERE agency_id=$1 AND id=$2",[own.agency,seed.batch]);
  await admin.query('UPDATE provider_import_source_status SET snapshot_generation=1 WHERE agency_id=$1',[own.agency]);
  assert.equal((await read(own)).status,500,'a future proposal generation is inconsistent with its source status');
  await admin.query('DELETE FROM provider_import_review_proposals WHERE agency_id=$1 AND id=$2',[own.agency,seed.ids[1]]);
  await admin.query('DELETE FROM provider_import_source_status WHERE agency_id=$1',[own.agency]);
  const orphan = await read(own,{cursor:nextCursor});
  assert.equal(orphan.status,500);
  assert.equal(Object.hasOwn(orphan.body,'items'),false);
  assert.equal(JSON.stringify(orphan.body).includes(seed.privateMarker),false);
});

test('Partial proposal filter paginates only linked omissions, ties cursors to the filter and reads metadata only', async t => {
  const f=await fixture(t,{seedViews:false}), other=await fixture(t,{seedViews:false});
  const owner=f.actors['admin-a'];
  async function urlFor(env) {
    env.setActor(env.actors['admin-a']);
    return env.app.listen({host:'127.0.0.1',port:0});
  }
  const origin=await urlFor(f), foreign=await urlFor(other);
  const seed=await seedClaimWizardSummaries(admin,f.agency,owner.id,5);
  const ids=[];
  for(const [index,createdAt] of ['2026-01-02T00:00:00Z','2025-12-31T00:00:00Z'].entries()) {
    const id=randomUUID(),batch=randomUUID();
    const rows=JSON.stringify([{sourceRecordId:'synthetic-A'},{sourceRecordId:'synthetic-B'}]);
    await admin.query(`INSERT INTO provider_import_review_proposals
      (agency_id,source,id,page_key,checkpoint_version,snapshot_generation,worker_runtime_id,items,item_count,payload_hash,created_at)
      VALUES($1,'ClaimWizard',$2,$3,3,2,$4,$5::jsonb,2,$6,$7)`,[f.agency,id,createHash('sha256').update(id).digest('hex'),seed.worker,rows,createHash('sha256').update(rows).digest(),createdAt]);
    await admin.query(`INSERT INTO import_batches(id,agency_id,source,source_mode,status,items,item_count,created_by)
      VALUES($1,$2,'ClaimWizard','provider_sync_review',$3,$4::jsonb,1,$5)`,[batch,f.agency,index===0?'draft':'cancelled',index===0?'[{"sourceRecordId":"synthetic-A"}]':'[]',owner.id]);
    await admin.query('INSERT INTO provider_import_review_conversions(agency_id,proposal_id,batch_id,created_by,request_hash) VALUES ($1,$2,$3,$4,$5)',
      [f.agency,id,batch,owner.id,createHash('sha256').update(batch).digest()]);
    ids.push(id);
  }
  async function read(base,selection,cursor) {
    const query=new URLSearchParams({source:'ClaimWizard',limit:'1',...(selection?{selection}:{}),...(cursor?{cursor}:{})});
    const response=await fetch(base+summaries+'?'+query);
    return {status:response.status,body:await response.json()};
  }
  f.queries.length=0;
  const first=await read(origin,'partial');
  assert.equal(first.status,200);
  assert.deepEqual(first.body.items.map(row=>row.id),ids.slice(0,1));
  assert.ok(first.body.nextCursor);
  assert.equal(first.body.items[0].itemCount-first.body.items[0].conversion.itemCount,1);
  const history=await read(origin,'partial',first.body.nextCursor);
  assert.equal(history.status,200);
  assert.deepEqual(history.body.items.map(row=>row.id),ids.slice(1));
  assert.equal(history.body.items[0].conversion.status,'cancelled');
  assert.equal(history.body.nextCursor,null);
  assert.doesNotMatch(f.queries.join(' '),/\b(items|reviewed_rows|request_hash|payload_hash|page_key)\b/i);
  const all=await read(origin);
  assert.ok(all.body.nextCursor);
  assert.equal((await read(origin,'partial',all.body.nextCursor)).status,400);
  assert.equal((await read(origin,null,first.body.nextCursor)).status,400);
  assert.equal((await read(foreign,'partial',first.body.nextCursor)).status,400);
  assert.deepEqual((await read(foreign,'partial')).body,{items:[],nextCursor:null});
});

test('The exceptions worklist pages distinct visible proposals, preserving recorded history across conversion and snapshot rollover', async t=>{
  const f=await importReadFixture(t,{recordCount:0,draftCount:0});
  const seed=await seedClaimWizardSummaries(admin,f.h.agency,f.requester.id,2);
  async function stage(day,{invalid=false,sensitive=false}={}) {
    const id=randomUUID(),rows=syntheticImportRows(id,3);
    if(invalid){rows[1].lossDate='';rows[2].lossDate='';}
    if(sensitive)rows[0].mortgageLenderName='Private synthetic lender';
    const items=JSON.stringify(rows);
    await admin.query(`INSERT INTO provider_import_review_proposals
      (id,agency_id,source,page_key,checkpoint_version,snapshot_generation,worker_runtime_id,items,item_count,payload_hash,created_at)
      VALUES($1,$2,'ClaimWizard',$3,3,2,$4,$5,3,$6,'2026-11-01'::timestamptz+$7::int*interval '1 day')`,
      [id,f.h.agency,createHash('sha256').update(id).digest('hex'),seed.worker,items,createHash('sha256').update(items).digest(),day]);
    return id;
  }
  const sensitive=await stage(4,{invalid:true,sensitive:true}), ordinary=await stage(2,{invalid:true});
  const neverReviewed=await stage(3,{invalid:true}),healthy=await stage(5);
  async function record(id,rowNumber){
    const response=await f.produce('PUT','provider-sync-proposals/'+id+'/rows/'+rowNumber+'/exception',
      {snapshotGeneration:2,checkpointVersion:3,mappingVersion:1,classification:'invalid'});
    assert.equal(response.status,200,JSON.stringify(response.body));
  }
  await record(ordinary,2);await record(ordinary,3);await record(sensitive,2);
  const converted=await f.produce('POST','provider-sync-proposals/'+ordinary+'/convert-reviewed',
    {snapshotGeneration:2,checkpointVersion:3,mappingVersion:1,rows:[{rowNumber:1,clientDecision:'create_new'}]},3);
  assert.equal(converted.status,201,JSON.stringify(converted.body));
  await admin.query("UPDATE provider_import_source_status SET snapshot_generation=3 WHERE agency_id=$1 AND source='ClaimWizard'",[f.h.agency]);
  async function page(selection,cursor,env=f) {
    const query=new URLSearchParams({source:'ClaimWizard',limit:'1',...(selection?{selection}:{}),...(cursor?{cursor}:{})});
    return env.get('provider-sync-proposal-summaries?'+query);
  }
  f.h.queries.length=0;
  const newest=await page('exceptions');assert.equal(newest.status,200,JSON.stringify(newest.body));
  assert.deepEqual(newest.body.items.map(r=>r.id),[sensitive]);assert.equal(newest.body.items[0].status,'stale');
  assert.ok(newest.body.nextCursor);assert.equal(newest.body.items[0].conversion,null);
  const older=await page('exceptions',newest.body.nextCursor);
  assert.deepEqual(older.body.items.map(r=>r.id),[ordinary]);assert.equal(older.body.nextCursor,null);
  assert.equal(older.body.items[0].conversion.batchId,converted.body.batchId);
  const sql=f.h.queries.find(q=>q.includes('provider_import_review_exceptions'));
  assert.ok(sql);assert.doesNotMatch(sql,/\b(items|recorded_by|classification|payload_hash|source_record_id)\b/i);
  const hidden=await readProviderImportProposalSummaries({database:admin,agencyId:f.h.agency,source:'ClaimWizard',
    selection:'exceptions',mortgageVisible:false});
  assert.deepEqual(hidden.items.map(r=>r.id),[ordinary]);
  for(const id of [healthy,neverReviewed]){
    const untouched=await f.get('provider-sync-proposals/'+id+'/exceptions');
    assert.equal(untouched.status,200);
    assert.deepEqual(untouched.body.items,[]);
  }
  assert.equal((await page('partial',newest.body.nextCursor)).status,400);
  assert.equal((await page(undefined,newest.body.nextCursor)).status,400);
  const all=await page();assert.ok(all.body.nextCursor);assert.equal((await page('exceptions',all.body.nextCursor)).status,400);
  const other=await importReadFixture(t,{recordCount:0,draftCount:0});
  assert.equal((await page('exceptions',newest.body.nextCursor,other)).status,400);
  assert.deepEqual((await page('exceptions',null,other)).body,{items:[],nextCursor:null});
});

test('Pending and corrected worklists paginate mixed proposals and a restricted correction never becomes pending again',async t=>{
  const f=await providerExceptionFixture(t);
  const worker=(await admin.query('SELECT worker_runtime_id FROM provider_import_review_proposals WHERE agency_id=$1 AND id=$2',
    [f.h.agency,f.proposalId])).rows[0].worker_runtime_id;
  async function stage(rows,checkpoint){
    const id=randomUUID(),items=JSON.stringify(rows);
    await admin.query(`INSERT INTO provider_import_review_proposals
      (id,agency_id,source,page_key,checkpoint_version,snapshot_generation,worker_runtime_id,items,item_count,payload_hash)
      VALUES($1,$2,'ClaimWizard',$3,$4,2,$5,$6,$7,$8)`,[id,f.h.agency,createHash('sha256').update(id).digest('hex'),
        checkpoint,worker,items,rows.length,createHash('sha256').update(items).digest()]);
    return id;
  }
  const invalid=()=>({...syntheticImportRows(randomUUID(),1)[0],lossDate:''});
  const restrictedOriginal=invalid(),pendingOnly=await stage([invalid()],3),correctedOnly=await stage([restrictedOriginal],3);
  async function admit(id,ordinal,classification='invalid'){
    const r=await f.produce('PUT','provider-sync-proposals/'+id+'/rows/'+ordinal+'/exception',{...f.decision,classification});
    assert.equal(r.status,200,JSON.stringify(r.body));
  }
  await admit(f.proposalId,1);await admit(f.proposalId,2,'conflict');await admit(pendingOnly,1);await admit(correctedOnly,1);
  await admin.query("UPDATE provider_import_source_status SET checkpoint_version=4 WHERE agency_id=$1 AND source='ClaimWizard'",[f.h.agency]);
  async function correct(original,row,mortgage){
    const rows=[...syntheticImportRows(randomUUID(),1),{...row,lossDate:'2026-11-02',sourceVersion:'v2'}];
    if(mortgage)rows[0].mortgageLoanStatus='active'; // Restricted incomplete data is on the omitted target row.
    const targetProposalId=await stage(rows,4);
    const result=await f.produce('POST','provider-sync-proposals/'+targetProposalId+'/convert-reviewed',{snapshotGeneration:2,
      checkpointVersion:4,mappingVersion:1,rows:[{rowNumber:2,clientDecision:'create_new'}]},4);
    assert.equal(result.status,201,JSON.stringify(result.body));
    const targetBatchId=result.body.batchId;
    assert.equal((await f.produce('POST','batches/'+targetBatchId+'/submit',{},1)).status,200);
    assert.equal((await f.produce('POST','batches/'+targetBatchId+'/decision',{decision:'approve'},2,f.reviewer)).status,200);
    const correction=await f.produce('PUT','provider-sync-proposals/'+original+'/rows/1/exception/correction',
      {targetProposalId,targetBatchId,targetBatchVersion:3});
    assert.equal(correction.status,200,JSON.stringify(correction.body));
    return targetBatchId;
  }
  await correct(f.proposalId,f.rows[0],false);
  const restrictedBatch=await correct(correctedOnly,restrictedOriginal,true);
  assert.equal((await f.produce('POST','batches/'+restrictedBatch+'/reverse',{reason:'Synthetic reversal after verified correction.'},3)).status,200);
  async function read(selection,cursor,env=f){
    const query=new URLSearchParams({source:'ClaimWizard',selection,limit:'1',...(cursor?{cursor}:{})});
    return env.get('provider-sync-proposal-summaries?'+query);
  }
  const pending='pending_exceptions',corrected='corrected_exceptions';
  for(const [selection,expected] of [[pending,[pendingOnly,f.proposalId]],[corrected,[correctedOnly,f.proposalId]]]){
    const first=await read(selection);assert.equal(first.status,200,JSON.stringify(first.body));
    assert.ok(first.body.nextCursor);const second=await read(selection,first.body.nextCursor);
    assert.equal(second.status,200);assert.equal(second.body.nextCursor,null);
    assert.deepEqual([...first.body.items,...second.body.items].map(r=>r.id),expected);
    for(const other of ['exceptions',selection===pending?corrected:pending])assert.equal((await read(other,first.body.nextCursor)).status,400);
  }
  const ids=async selection=>(await readProviderImportProposalSummaries({database:admin,agencyId:f.h.agency,source:'ClaimWizard',
    selection,mortgageVisible:false})).items.map(row=>row.id);
  assert.deepEqual(await ids(pending),[pendingOnly,f.proposalId]);
  assert.deepEqual(await ids(corrected),[f.proposalId]);
  const other=await importReadFixture(t,{recordCount:0,draftCount:0});
  for(const selection of [pending,corrected]){
    assert.deepEqual((await read(selection,null,other)).body,{items:[],nextCursor:null});
    assert.equal((await read(selection,(await read(selection)).body.nextCursor,other)).status,400);
  }
});
