import test from 'node:test';
import assert from 'node:assert/strict';
import {planApiTestBatches,createApiTestSummaryCollector,runApiTestBatches} from './api-test-batches.js';
const summary=(pass=1,fail=0,cancelled=0)=>({tests:pass+fail+cancelled,pass,fail,cancelled,skipped:0,todo:0});
const io=()=>({write(){}});
const files=['a.test.js','b.test.js','c.test.js'];
test('Batch plan preserves the entire ordered selection once, including the final partial batch',()=>{
 const input=Array.from({length:137},(_,i)=>`/test/case-${i}.test.js`),plan=planApiTestBatches(input);assert.deepEqual(plan.map(x=>x.length),[64,64,9]);assert.deepEqual(plan.flat(),input);assert.ok(Object.isFrozen(plan)&&plan.every(Object.isFrozen));assert.throws(()=>plan[0].push('x'));
 for(const value of [[],['a','a'],[''],[1]])assert.throws(()=>planApiTestBatches(value));for(const size of [0,-1,65,1.5,NaN])assert.throws(()=>planApiTestBatches(files,size));
});
test('Reporter collector handles fragmented UTF8 and does not forward unlabelled intermediate totals',()=>{
 const output=[],c=createApiTestSummaryCollector({label:'1/2',write:s=>output.push(s)}),bytes=Buffer.from('✔ case\nℹ tests 2\nℹ pass 1\nℹ fail 0\nℹ cancelled 0\nℹ skipped 1\nℹ todo 0\n');for(const byte of bytes)c.push(Buffer.from([byte]));const result=c.finish();assert.deepEqual(result,{tests:2,pass:1,fail:0,cancelled:0,skipped:1,todo:0});assert.equal(output.filter(x=>/^ℹ /.test(x)).length,0);assert.ok(output.join('').includes('API batch 1/2: ℹ tests 2'));
});
test('Node 22 TAP totals are collected only from the complete coordinator footer',()=>{
 const footer=['1..1','# tests 1','# suites 0','# pass 1','# fail 0','# cancelled 0','# skipped 0','# todo 0','# duration_ms 9.125'];
 const prefix=['TAP version 13','# tests 800','    1..1','    # pass 700','ok 1 - synthetic'];
 function collect(lines){
  const output=[],collector=createApiTestSummaryCollector({label:'1/1',write:s=>output.push(s)});
  const bytes=Buffer.from(lines.join('\r\n')+'\r\n');
  for(const byte of bytes)collector.push(Buffer.from([byte]));
  return {actual:collector.finish(),output:output.join('')};
 }
 const complete=collect([...prefix,...footer]);
 assert.deepEqual(complete.actual,{...summary(),suites:0,duration_ms:9.125});
 assert.ok(complete.output.includes('API batch 1/1: # tests 1'));
 for(const bad of [footer.slice(1),footer.slice(0,-1),footer.filter(l=>l!=='# skipped 0'),
  [...footer,'# pass 5'],[...footer.slice(0,2),'# tests 1',...footer.slice(2)]])
  assert.deepEqual(collect([...prefix,...bad]).actual,{});
});
test('Every batch is awaited serially, uses unchanged environment and contributes disjoint verified counts',async()=>{
 const events=[],progress=[],environment={PRIVATE:'not for manifest'},output=[];let active=0;
 const result=await runApiTestBatches(files,{batchSize:2,env:environment,cwd:'/own',timeoutMs:500,stdout:{write:s=>output.push(s)},stderr:io(),writeProgress:async v=>progress.push(structuredClone(v)),runBatch:async request=>{assert.equal(active++,0);assert.equal(request.env,environment);assert.equal(request.timeoutMs,500);events.push([...request.files]);await Promise.resolve();active--;return{code:0,summary:summary(request.files.length),outputComplete:true}}});
 assert.deepEqual(events,[files.slice(0,2),files.slice(2)]);assert.equal(result.exitCode,0);assert.equal(result.complete,true);assert.equal(result.aggregate.pass,3);assert.equal(progress.at(-1).selectedFiles.length,3);assert.ok(!JSON.stringify(progress).includes('not for manifest'));assert.equal(output.filter(x=>x==='ℹ tests 3\n').length,1);
});
test('Assertion failures are retained while later selected batches still execute',async()=>{
 let n=0;const r=await runApiTestBatches(files,{batchSize:1,stdout:io(),stderr:io(),writeProgress:async()=>{},runBatch:async()=>({code:n++===0?1:0,summary:n===1?summary(0,1):summary(),outputComplete:true})});assert.equal(n,3);assert.equal(r.exitCode,1);assert.equal(r.complete,true);assert.equal(r.aggregate.fail,1);assert.equal(r.aggregate.pass,2);
});
test('Timeout or cancellation stops the plan and never marks pending files completed',async()=>{
 for(const timed of [true,false]){let n=0;const r=await runApiTestBatches(files,{batchSize:1,stdout:io(),stderr:io(),writeProgress:async()=>{},runBatch:async()=>{n++;return{code:timed?124:1,summary:summary(0,0,1),outputComplete:true}}});assert.equal(n,1);assert.equal(r.complete,false);assert.equal(r.exitCode,timed?124:1);assert.equal(r.batches.filter(x=>x.state==='pending').length,2);}
});
test('Missing, unbalanced, negative or unsafe summaries cannot produce a complete success',async()=>{
 for(const observed of [null,{...summary(),tests:7},{...summary(),pass:-1},{...summary(),tests:Number.MAX_SAFE_INTEGER+1}]){const r=await runApiTestBatches(files,{batchSize:2,stdout:io(),stderr:io(),writeProgress:async()=>{},runBatch:async()=>({code:0,summary:observed,outputComplete:true})});assert.equal(r.exitCode,1);assert.equal(r.complete,false);}
});
test('Unknown start or undrained output failure remains bounded and is sanitized',async()=>{
 const errors=[];for(const runBatch of [async()=>{throw Error('PRIVATE credential must not appear')},async()=>({code:0,summary:summary(),outputComplete:false})]){const r=await runApiTestBatches(files,{stdout:io(),stderr:{write:s=>errors.push(s)},writeProgress:async()=>{},runBatch});assert.equal(r.complete,false);assert.equal(r.exitCode,1);}assert.ok(!errors.join('').includes('PRIVATE credential'));
});
test('A zero exit with reporter assertion failures is inconsistent and cannot be accepted',async()=>{
 let n=0;const r=await runApiTestBatches(files,{batchSize:1,stdout:io(),stderr:io(),writeProgress:async()=>{},runBatch:async()=>{n++;return{code:0,summary:summary(0,1),outputComplete:true}}});assert.equal(n,1);assert.equal(r.complete,false);assert.equal(r.exitCode,1);assert.equal(r.batches[0].state,'inconsistent');
});
