import test from 'node:test';
import assert from 'node:assert/strict';
import {planCsvBatches,CLAIM_WIZARD_CSV_FILE_MAX_BYTES,CLAIM_WIZARD_CSV_FILE_MAX_ROWS,CLAIM_WIZARD_CSV_BATCH_MAX_JSON_BYTES} from './import-csv-batches.js';
import {projectBatchMatches} from './staff-import-preview-batches.js';
import {csvFile,csvRow,csvText,fixture,deferred} from './staff-import-preview-test-fixture.js';

test('Staff reads at most 10,000 records and 16 MiB, with no transport on selecting or rejecting a file',async t=>{
  const f=fixture(),c=f.create();t.after(()=>c.dispose());
  const exact='id\n'+'a\n'.repeat(CLAIM_WIZARD_CSV_FILE_MAX_ROWS);
  assert.equal(await c.selectFile(csvFile(exact)),true);
  assert.equal(c.state.batches.length,100);
  assert.equal(await c.selectFile(csvFile(exact+'a')),false);
  assert.equal(c.state.rowCount,0);
  let read=false;
  assert.equal(await c.selectFile({size:CLAIM_WIZARD_CSV_FILE_MAX_BYTES+1,text:()=>{read=true;}}),false);
  assert.equal(read,false);
  assert.equal(f.calls.filter(r=>r[0]!=='caps').length,0);
});
test('Batch planning splits UTF-8 projected JSON by byte size and recalculates when mappings change',()=>{
  const rows=Array.from({length:100},()=>({tag:'a',wide:'😀'.repeat(900)}));
  assert.deepEqual(planCsvBatches(rows,{sourceRecordId:'tag'}).map(b=>b.rowCount),[100]);
  const batches=planCsvBatches(rows,{sourceRecordId:'tag'},{client:{wide:'wide'}});
  assert.equal(batches.length,2);
  for(const b of batches)assert.equal(b.projectedBytes,new TextEncoder().encode(JSON.stringify(rows.slice(b.start,b.end))).byteLength);
  assert.ok(batches.every(b=>b.projectedBytes<=CLAIM_WIZARD_CSV_BATCH_MAX_JSON_BYTES));
});
const ids=['A','B'];
const match={batchId:'a1111111-1111-4111-8111-111111111111',source:'ClaimWizard',status:'pending',itemCount:2,createdAt:'2026-12-01T00:00:00Z',sourceRecordIds:['A']};
const good=()=>({matches:[structuredClone(match)],unmatchedSourceRecordIds:['B']});
test('Batch reconciliation returns only original identities and minimized immutable summaries',()=>{
  const response=good(),mapped=projectBatchMatches(response,ids);
  response.matches[0].sourceRecordIds.length=0;
  assert.deepEqual(mapped,[{batchId:match.batchId,status:'pending',sourceRecordIds:['A']}]);
  assert.ok(Object.isFrozen(mapped[0].sourceRecordIds));
});
for(const [name,change] of [
  ['unrelated row',v=>v.matches[0].sourceRecordIds=['C']],['missing row',v=>v.unmatchedSourceRecordIds=[]],
  ['both matched and unmatched',v=>v.unmatchedSourceRecordIds.push('A')],['duplicate batch',v=>v.matches.push(v.matches[0])],
  ['unknown status',v=>v.matches[0].status='rejected'],['foreign source',v=>v.matches[0].source='Airtable'],
  ['row payload',v=>v.matches[0].rows=[]],['duplicate unmatched',v=>v.unmatchedSourceRecordIds.push('B')]
])test('Reconciliation rejects '+name,()=>{const value=good();change(value);assert.throws(()=>projectBatchMatches(value,ids));});
test('Dropping a pending multi-batch reconciliation discards rows and late results',async t=>{
  const f=fixture(),c=f.create(),seen=deferred(),pending=deferred();t.after(()=>c.dispose());
  f.hooks.reconcile=body=>{seen.resolve(body);return pending.promise;};
  const rows=Array.from({length:101},(_,i)=>csvRow('REC-'+i));
  await c.selectFile(csvFile(csvText(rows)));
  const request=c.preview();
  const body=await seen.promise;
  c.hide();
  pending.resolve({matches:[],unmatchedSourceRecordIds:body.sourceRecordIds});
  assert.equal(await request,false);
  assert.equal(c.captureProposal(),null);
  assert.equal(c.state.rowCount,0);
});

test('Staff cross-batch claim collisions use the tenant index identity and keep the original file row numbers',async t=>{
  const f=fixture(),c=f.create();t.after(()=>c.dispose());
  const rows=Array.from({length:104},(_,i)=>csvRow('ROW-'+(i+1)));
  for(const [i,claimNumber] of [[0,'Faß1'],[1,'Fass1'],[2,'##'],[3,'   '],[100,'Fa1'],[101,'☃'],[102,'   '],[103,'']])
    rows[i]['claim number']=claimNumber;
  assert.equal(await c.selectFile(csvFile(csvText(rows))),true);
  assert.equal(c.state.batches.length,2);
  const expected=[
    [[1,'conflict',101],[2,'new_candidate',null],[3,'conflict',102],[4,'invalid',null]],
    [[101,'conflict',1],[102,'conflict',3],[103,'invalid',null],[104,'invalid',null]],
  ];
  for(const [index,want] of expected.entries()){
    if(index)c.selectBatch(index);
    assert.equal(await c.preview(),true);
    for(const [fileRowNumber,status,other] of want){
      const item=c.state.result.rows.find(r=>r.fileRowNumber===fileRowNumber);
      assert.equal(item.status,status,'file row '+fileRowNumber);
      assert.deepEqual(item.issues.filter(issue=>issue.startsWith('Número de expediente repetido')),
        other?['Número de expediente repetido en la fila '+other+' del archivo.']:[]);
    }
  }
});
