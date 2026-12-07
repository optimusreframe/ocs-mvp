import test from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {importReadFixture, syntheticImportMapping, syntheticImportRows} from './staff-import-center-api-fixture.js';
import {admin} from './staff-shared-view-api-fixture.js';
import {createStaffClaimsWorkspace} from '../../src/staff-claims-workspace.js';
import {createStaffImportPreviewController} from '../../src/staff-import-preview-controller.js';
import {createStaffImportDraftController} from '../../src/staff-import-draft-controller.js';
import {csvFile,csvText,csvRow} from '../../src/staff-import-preview-test-fixture.js';

test('Resume a 105-row file after a lost acknowledgement, skip a last-batch conflict and reverse only the independent batch', async t=>{
  const f=await importReadFixture(t,{recordCount:0,draftCount:0});
  const wire=[],entries=new Map();
  let loseConfirmation=true;
  const storage={getItem:k=>entries.get(k)??null,setItem:(k,v)=>entries.set(k,v),removeItem:k=>entries.delete(k)};
  const context={mode:'workspace-unavailable',selectedAgency:{agencyId:f.h.agency,membershipId:f.requester.membershipId,role:f.requester.role}};
  const createPath='/v1/import-center/batches';
  const client=createStaffClaimsWorkspace({agencyId:f.h.agency,async fetchImpl(path,options={}){
    const entry={path,body:options.body,method:options.method??'GET'};
    wire.push(entry);
    const response=await fetch(new URL(path,f.origin),options);
    entry.status=response.status;
    if(path===createPath&&options.method==='POST'&&loseConfirmation){
      loseConfirmation=false;
      assert.equal(response.status,201);
      await response.arrayBuffer();
      return new Response('{}',{status:502});
    }
    return response;
  }});
  const rows=Array.from({length:105},(_,i)=>csvRow('T2373-MULTI-'+(i+1)));
  rows[104]['claim number']=rows[98]['claim number'].replaceAll('-','').toLowerCase();
  const value=csvText(rows);
  const options={client,getContext:()=>context,getStorage:()=>storage};
  async function openRange(index){
    const c=createStaffImportPreviewController(options);
    const before=wire.filter(r=>r.method==='POST').length;
    assert.equal(await c.selectFile(csvFile(value)),true);
    assert.deepEqual(c.state.batches.map(b=>b.rowCount),[100,5]);
    assert.equal(c.selectBatch(index),true);
    assert.equal(wire.filter(r=>r.method==='POST').length,before);
    assert.equal(await c.preview(),true,c.state.error);
    const source=c.captureProposal();
    c.dispose();
    return {input:source.input,preview:source.preview};
  }
  function draft(sourceSnapshot){
    const c=createStaffImportDraftController({...options,sourceSnapshot});
    t.after(()=>c.dispose());
    return c;
  }
  async function stage(snapshot,exclude){
    const c=draft(snapshot);
    assert.equal(await c.verify(),true);
    assert.equal(c.selectRemainingNew(),true);
    for(const row of c.state.rows.filter(row=>exclude.includes(row.fileRowNumber)))assert.equal(c.select(row,false),true);
    assert.equal(await c.prepare(),true);
    return c;
  }
  const first=await openRange(0);
  assert.equal(first.preview.rows[98].status,'conflict');
  const original=await stage(first,[1]);
  assert.equal(original.state.review.rows.length,98);
  assert.equal(await original.confirm(),false);
  assert.equal(original.state.message,'uncertain');
  assert.doesNotMatch(JSON.stringify([...entries]),/T2373-MULTI|PRIVATE|mapping|customerName|fileRowNumber/);
  original.dispose();
  const recovery=draft(null);
  assert.equal(await recovery.verify(),true);
  assert.equal(await recovery.recover(),true);
  const firstId=recovery.state.proof.batchId;
  assert.equal(await recovery.finish(),true);
  assert.equal(entries.size,0);
  const resumed=await openRange(0);
  assert.equal(resumed.preview.importableCount,1);
  assert.equal(resumed.preview.rows[0].status,'new_candidate');
  assert.ok(resumed.preview.rows[1].issues.some(issue=>issue.includes(firstId)));
  const last=await openRange(1);
  assert.deepEqual(last.preview.rows.map(row=>row.fileRowNumber),[101,102,103,104,105]);
  assert.equal(last.preview.rows.at(-1).status,'conflict');
  const second=await stage(last,[]);
  assert.equal(second.state.review.rows.length,4);
  assert.equal(await second.confirm(),true,second.state.error);
  const secondId=second.state.proof.batchId;
  assert.equal(await second.finish(),true);
  const creates=wire.filter(r=>r.path===createPath&&r.method==='POST');
  assert.deepEqual(creates.map(r=>JSON.parse(r.body).rows.length),[98,4]);
  for(const {body} of wire.filter(r=>r.body))assert.doesNotMatch(body,/NEVER SEND|unused PRIVATE|fileRowNumber/);
  assert.deepEqual(wire.filter(r=>r.path===createPath+'/reconcile').map(r=>JSON.parse(r.body).sourceRecordIds.length),[100,100,5]);

  for(const id of [firstId,secondId]){
    const submit=await f.produce('POST','batches/'+id+'/submit',{},1);
    assert.equal(submit.status,200);
    const approve=await f.produce('POST','batches/'+id+'/decision',{decision:'approve'},2,f.reviewer);
    assert.equal(approve.status,200,JSON.stringify(approve.body));
  }
  const dependency=await admin.query(`INSERT INTO tasks(id,agency_id,claim_id,title,assignee_membership_id,priority,status,created_by)
    SELECT $1,agency_id,claim_id,'Synthetic dependency after approval',$2,'normal','open',$3
    FROM import_source_records WHERE agency_id=$4 AND batch_id=$5 LIMIT 1`,
    [randomUUID(),f.requester.membershipId,f.requester.id,f.h.agency,secondId]);
  assert.equal(dependency.rowCount,1);
  const reason={reason:'Synthetic per-batch reversal after independent review.'};
  const blocked=await f.produce('POST','batches/'+secondId+'/reverse',reason,3);
  assert.equal(blocked.status,409,JSON.stringify(blocked.body));
  const reversed=await f.produce('POST','batches/'+firstId+'/reverse',reason,3);
  assert.equal(reversed.status,200,JSON.stringify(reversed.body));
  const lineage=await admin.query(`SELECT b.id,b.status,count(*)::int AS rows,count(c.id)::int AS remaining
    FROM import_batches b JOIN import_source_records r ON r.batch_id=b.id AND r.agency_id=b.agency_id
    LEFT JOIN claims c ON c.id=r.claim_id AND c.agency_id=r.agency_id
    WHERE b.agency_id=$1 GROUP BY b.id,b.status`,[f.h.agency]);
  assert.deepEqual(lineage.rows.find(r=>r.id===firstId),{id:firstId,status:'reversed',rows:98,remaining:0});
  assert.deepEqual(lineage.rows.find(r=>r.id===secondId),{id:secondId,status:'applied',rows:4,remaining:4});
});

test('Concurrent CSV proposals with different nonces reserve overlapping source identities only once',async t=>{
  const f=await importReadFixture(t,{recordCount:0,draftCount:0});
  const rows=syntheticImportRows('MULTI-RACE',2);
  const body=ordered=>({source:'ClaimWizard',mapping:syntheticImportMapping,rows:ordered,sourceRecordIds:ordered.map(r=>r.sourceRecordId),createNewClientIds:ordered.map(r=>r.sourceRecordId)});
  const create=ordered=>fetch(f.origin+'/v1/import-center/batches',{method:'POST',headers:{'content-type':'application/json','idempotency-key':randomUUID()},body:JSON.stringify(body(ordered))});
  const hold=f.h.hold('INSERT INTO import_batches('),first=create(rows);
  let second,waiting=false;
  try{
    await hold.ready;
    f.h.setActor(f.reviewer);
    second=create([...rows].reverse());
    for(let i=0;i<200&&!waiting;i++){
      const activity=await admin.query('SELECT wait_event_type,wait_event FROM pg_stat_activity WHERE pid=$1',[f.h.pid]);
      waiting=activity.rows[0]?.wait_event_type==='Lock'&&activity.rows[0]?.wait_event==='advisory';
      if(!waiting)await new Promise(resolve=>setTimeout(resolve,10));
    }
  }finally{hold.release();}
  const responses=await Promise.all([first,second]);
  assert.equal(waiting,true,'the second principal waits on the shared source identity lock');
  assert.deepEqual(responses.map(r=>r.status),[201,409]);
  await Promise.all(responses.map(r=>r.arrayBuffer()));
  const result=await admin.query('SELECT item_count FROM import_batches WHERE agency_id=$1',[f.h.agency]);
  assert.deepEqual(result.rows,[{item_count:2}]);
});
