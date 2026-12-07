import test from 'node:test';
import assert from 'node:assert/strict';
import {createHash,randomBytes,randomUUID} from 'node:crypto';
import {spawnSync} from 'node:child_process';
import {admin,fixture} from './staff-shared-view-api-fixture.js';
import {createEncryptedProviderCheckpoint} from '../imports/provider-cursor-repository.js';
import {stageProviderImportReviewProposal} from '../imports/provider-import-review-repository.js';
import {runProviderSyncPage} from '../imports/provider-sync-cycle.js';

test('worker commits the terminal receipt and cursor together and a fresh reader recovers both generations',async t=>{
  const h=await fixture(t,{seedViews:false});
  const agencyId=h.agency;
  const source='ClaimWizard',workerRuntimeId=randomUUID();
  const keyRing={activeKeyId:'local',keys:new Map([['local',randomBytes(32)]])};
  const expiry=new Date(Date.now()+600000).toISOString();
  let client=await admin.connect();
  t.after(()=>client.release(true));
  async function scope(){
    await client.query('SET ROLE ocs_provider_sync_worker');
    await client.query("SELECT set_config('ocs.agency_id',$1,false)",[agencyId]);
  }
  await scope();
  let interrupt=false, interrupted=false;
  const database={
    query:(sql,params)=>client.query(sql,params),
    async withTenantTransaction(fn){
      await client.query('BEGIN');
      try {
        const result=await fn({query:(sql,params)=>{
          if(interrupt && sql.startsWith('UPDATE provider_import_sync_checkpoints') && sql.includes('page_count=page_count+1')) {
            interrupted=true;return client.query('SELECT 1/0');
          }
          return client.query(sql,params);
        }});
        await client.query('COMMIT');return result;
      } catch(e){await client.query('ROLLBACK');t.diagnostic(e.message);throw e;}
    }
  };
  await createEncryptedProviderCheckpoint({database,agencyId,source,keyRing,cursor:'start',cursorExpiresAt:expiry});
  const hash=x=>createHash('sha256').update(x).digest('hex');
  const end=(generation,startCheckpoint,pages)=>({kind:'synthetic-claimwizard-full-export-end-v1',agencyId,
    scopeDigest:hash('synthetic-whole-agency'),generation,startCheckpoint,endCheckpoint:startCheckpoint+pages.length-1,
    pageCount:pages.length,rowCount:pages.flat().length,pages:pages.map(ids=>({identityDigest:hash(JSON.stringify(ids)),rowCount:ids.length}))});
  let staged;
  const adapterCursors=[];
  const run=(ids,exportEnd)=>runProviderSyncPage({agencyId,source,database,keyRing,
    adapter:{readPage:async({cursor})=>{adapterCursors.push(cursor);return {items:ids.map(sourceRecordId=>({sourceRecordId})),nextCursor:randomUUID(),cursorExpiresAt:expiry,
      ...(exportEnd && {exportEnd:structuredClone(exportEnd)})}}},
    commitPage:async page=>{
      staged={database:page.database,agencyId,source,workerRuntimeId,items:structuredClone(page.items),pageKey:page.pageKey,
        snapshotGeneration:page.snapshotGeneration,checkpointVersion:page.expectedVersion,exportEnd:page.exportEnd};
      await stageProviderImportReviewProposal(staged);
    }});
  const requestNext=(version,who='admin-a')=>h.request('POST','/v1/import-center/provider-sync-restart-requests',{
    who,headers:{'if-match':'"'+version+'"'},payload:{source,expectedCheckpointVersion:version}});
  const firstRows=['synthetic-missing','synthetic-other','synthetic-duplicate'];
  const lastRows=['synthetic-stable','synthetic-duplicate'];
  const first=end(1,1,[firstRows,lastRows]);
  const status=async(header)=> (await h.request('GET','/v1/import-center/provider-sync-status',{
    who:'admin-a',headers:header?{'x-ocs-export-closure':header}:{}})).body.items[0];
  await run(firstRows);
  assert.equal(Object.hasOwn(await status('1'),'exportClosed'),false);
  const head=async()=>(await database.query('SELECT version FROM provider_import_sync_checkpoints WHERE agency_id=$1',[agencyId])).rows[0].version;
  const saved=async()=>(await database.query('SELECT id,export_end FROM provider_import_review_proposals WHERE agency_id=$1 ORDER BY checkpoint_version',[agencyId])).rows;
  assert.equal((await requestNext(2)).r.statusCode,409);
  interrupt=true;
  await assert.rejects(run(lastRows,first));
  assert.equal(await head(),2);assert.equal((await saved()).length,1);
  assert.ok(interrupted);
  interrupt=false;
  const altered=structuredClone(first);altered.pages[0].identityDigest=hash('wrong');
  await assert.rejects(run(lastRows,altered));
  assert.equal(await head(),2);assert.equal((await saved()).length,1);
  assert.equal((await run(lastRows,first)).version,3);
  client.release(true);client=await admin.connect();await scope();
  assert.deepEqual(await run(['synthetic-after-end']),{status:'stopped',processed:0});
  assert.equal(await head(),3);
  assert.equal((await status('1')).exportClosed,true);
  assert.equal(Object.hasOwn(await status(),'exportClosed'),false);
  assert.equal(Object.hasOwn(await status('0'),'exportClosed'),false);
  const other=await fixture(t,{seedViews:false});
  const otherRestart=await other.request('POST','/v1/import-center/provider-sync-restart-requests',{
    who:'admin-a',headers:{'if-match':'"3"'},payload:{source,expectedCheckpointVersion:3}});
  assert.equal(otherRestart.r.statusCode,404);
  const original=await saved();
  assert.deepEqual(original.map(row=>row.export_end),[null,first]);
  const retry=await stageProviderImportReviewProposal({...staged,database});
  assert.ok(retry.duplicate);assert.equal(retry.id,original[1].id);
  await assert.rejects(stageProviderImportReviewProposal({...staged,database,exportEnd:{...first,scopeDigest:hash('other')}}));
  await assert.rejects(stageProviderImportReviewProposal({...staged,database,pageKey:hash('different-page')}),{code:'23505'});
  await assert.rejects(stageProviderImportReviewProposal({...staged,database,exportEnd:null}));
  assert.deepEqual(await saved(),original);
  assert.equal((await requestNext(3,'adjuster-a')).r.statusCode,403);
  assert.equal((await requestNext(2)).r.statusCode,412);
  const [queued,duplicate]=await Promise.all([requestNext(3),requestNext(3)]);
  assert.equal(queued.r.statusCode,200,queued.r.body);
  assert.deepEqual(queued.body,duplicate.body);
  assert.equal(queued.body.status,'pending');
  assert.equal(await head(),3);
  const second=end(2,4,[['synthetic-stable']]);
  const readsBefore=adapterCursors.length;
  assert.equal((await run(['synthetic-stable'],second)).version,5);
  assert.deepEqual(adapterCursors.slice(readsBefore),['start']);
  assert.equal((await requestNext(3)).r.statusCode,412);
  const completed=(await database.query('SELECT status,completed_generation,requested_by FROM provider_import_sync_restart_requests WHERE agency_id=$1',[agencyId])).rows;
  assert.deepEqual(completed,[{status:'completed',completed_generation:2,requested_by:h.actors['admin-a'].id}]);
  const review=who=>spawnSync(process.execPath,['scripts/review-claimwizard-coverage.mjs'],{
    input:JSON.stringify({agencyId:who,previousGeneration:1,currentGeneration:2}),encoding:'utf8',timeout:15000});
  const recovered=review(agencyId);assert.equal(recovered.status,0,recovered.stdout+recovered.stderr);
  const references=[1,2].map(rowNumber=>({proposalId:original[0].id,rowNumber}));
  assert.deepEqual(JSON.parse(recovered.stdout).absentForReview,references);
  const route='/v1/import-center/claimwizard-export-absences';
  const query='?previousGeneration=1&currentGeneration=2&limit=1';
  const read=(env,queryString,who='admin-a')=>env.request('GET',route+queryString,{who});
  const page=await read(h,query);
  assert.equal(page.r.statusCode,200,page.r.body);
  assert.equal(page.r.headers['cache-control'],'private, no-store');
  assert.deepEqual(page.body,{items:[references[0]],previousGeneration:1,currentGeneration:2,ambiguousMissing:1,nextCursor:page.body.nextCursor});
  assert.equal(typeof page.body.nextCursor,'string');
  const continuation=query+'&cursor='+page.body.nextCursor;
  assert.deepEqual((await read(h,continuation)).body,{...page.body,items:[references[1]],nextCursor:null});
  for(const invalid of ['?previousGeneration=2&currentGeneration=2','?currentGeneration=2',query+'&unexpected=1',
    query+'&cursor=broken',continuation.replace('currentGeneration=2','currentGeneration=3'),query.replace('limit=1','limit=101')]){
    assert.equal((await read(h,invalid)).r.statusCode,400,invalid);
  }
  assert.equal((await read(other,continuation)).r.statusCode,400);
  const unavailable=await read(other,query);
  assert.equal(unavailable.r.statusCode,409);
  const missing=await read(h,query.replace('currentGeneration=2','currentGeneration=3'));
  assert.equal(missing.r.statusCode,409);
  assert.equal(missing.body.detail,unavailable.body.detail);
  assert.equal(Object.hasOwn(missing.body,'items'),false);
  assert.equal((await read(h,continuation,'adjuster-a')).r.statusCode,403);

  const barrier=h.hold("set_config('ocs.agency_id'");
  const nextPage=read(h,continuation);
  await barrier.ready;
  try {
    await admin.query("UPDATE memberships SET status='suspended' WHERE id=$1",[h.actors['admin-a'].membershipId]);
  } finally { barrier.release(); }
  const denied=await nextPage;
  assert.equal(denied.r.statusCode,403,denied.r.body);
  assert.equal(Object.hasOwn(denied.body,'items'),false);
  assert.equal(denied.queries.some(sql=>sql.includes('provider_import_review_proposals')),false);
  await admin.query("UPDATE memberships SET status='active' WHERE id=$1",[h.actors['admin-a'].membershipId]);
  assert.equal((await requestNext(5)).r.statusCode,200);
  const third=end(3,6,[['synthetic-stable']]);
  assert.equal((await run(['synthetic-stable'],third)).version,7);
  const stale=await read(h,continuation);
  assert.equal(stale.r.statusCode,409);
  assert.equal(Object.hasOwn(stale.body,'items'),false);
  const empty=await read(h,'?previousGeneration=2&currentGeneration=3');
  assert.equal(empty.r.statusCode,200,empty.r.body);
  assert.deepEqual(empty.body,{previousGeneration:2,currentGeneration:3,items:[],ambiguousMissing:0,nextCursor:null});
  assert.equal((await requestNext(7)).r.statusCode,200);
  const filtered={...end(4,8,[['synthetic-subset']]),scopeDigest:hash('another-synthetic-scope')};
  assert.equal((await run(['synthetic-subset'],filtered)).version,9);
  const mismatched=await read(h,'?previousGeneration=3&currentGeneration=4');
  assert.equal(mismatched.r.statusCode,409);
  assert.equal(mismatched.body.detail,unavailable.body.detail);
  assert.equal(Object.hasOwn(mismatched.body,'items'),false);
  const foreign=review(randomUUID());assert.equal(foreign.status,1);
  assert.deepEqual(JSON.parse(foreign.stdout),{status:'unverified',reason:'missing_stored_terminal_record'});
});
