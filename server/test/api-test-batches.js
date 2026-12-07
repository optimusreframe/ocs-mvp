/** Private synthetic API orchestration. All coordinators retain the same caller-owned database. */
import assert from 'node:assert/strict';
import path from 'node:path';
import {spawn} from 'node:child_process';
import {StringDecoder} from 'node:string_decoder';
import {stripVTControlCharacters} from 'node:util';
import {performance} from 'node:perf_hooks';
import {writeFile,rename} from 'node:fs/promises';
import {DEFAULT_API_TEST_TIMEOUT_MS,runChildWithTimeout} from './child-runner.js';
export const DEFAULT_API_TEST_BATCH_SIZE=64;
const fields=['tests','pass','fail','cancelled','skipped','todo'];
export function planApiTestBatches(files,batchSize=DEFAULT_API_TEST_BATCH_SIZE){
 assert.ok(Array.isArray(files)&&files.length>0&&files.every(f=>typeof f==='string'&&/^[a-z0-9][a-z0-9._-]*\.test\.js$/i.test(path.basename(f))),'Expected an explicit nonempty API test file selection.');
 assert.equal(new Set(files).size,files.length);assert.equal(new Set(files.map(f=>path.basename(f))).size,files.length);
 assert.ok(Number.isSafeInteger(batchSize)&&batchSize>=1&&batchSize<=DEFAULT_API_TEST_BATCH_SIZE);
 const out=[];for(let i=0;i<files.length;i+=batchSize)out.push(Object.freeze(files.slice(i,i+batchSize)));return Object.freeze(out);
}
export function createApiTestSummaryCollector({label,write}){
 const decoder=new StringDecoder('utf8'),summary={};let pending='',ended=false;
 const tapFields=['tests','suites','pass','fail','cancelled','skipped','todo','duration_ms'];
 let tap=false, footerIndex=null, invalidFooter=false;
 function line(raw){
  const clean=stripVTControlCharacters(raw).trimEnd();
  if(clean==='TAP version 13')tap=true;
  if(tap && /^1\.\.\d+$/.test(clean)){
   if(footerIndex!==null)invalidFooter=true;
   footerIndex=0;
  }else if(tap && footerIndex!==null && clean){
   // Child diagnostics are TAP comments too. Only a complete top-level
   // coordinator footer following its plan is eligible for aggregation.
   const m=/^# (\w+) (\d+(?:\.\d+)?)$/.exec(clean);
   if(!m || m[1]!==tapFields[footerIndex])invalidFooter=true;
   else{
    summary[m[1]]=Number(m[2]);footerIndex++;
    write(`API batch ${label}: ${raw}\n`);return;
   }
  }else if(!tap){
   const m=/^ℹ (tests|suites|pass|fail|cancelled|skipped|todo|duration_ms) (\d+(?:\.\d+)?)$/.exec(clean);
   if(m){summary[m[1]]=Number(m[2]);write(`API batch ${label}: ${raw}\n`);return;}
  }
  write(raw+'\n');
 }
 function flush(){let n;while((n=pending.indexOf('\n'))>=0){line(pending.slice(0,n).replace(/\r$/,''));pending=pending.slice(n+1);}}
 return{push(chunk){assert.ok(!ended);pending+=decoder.write(chunk);flush();},finish(){if(!ended){pending+=decoder.end();flush();if(pending)line(pending);pending='';ended=true;}return tap && (invalidFooter || footerIndex!==tapFields.length) ? {} : {...summary};}};
}
function validSummary(value){
 if(!value||!fields.every(k=>Number.isSafeInteger(value[k])&&value[k]>=0))return false;
 return value.tests===value.pass+value.fail+value.cancelled+value.skipped+value.todo;
}
async function closeWithin(promise,milliseconds){let timer;try{return await Promise.race([promise.then(()=>true),new Promise(resolve=>{timer=setTimeout(()=>resolve(false),milliseconds);})]);}finally{clearTimeout(timer);}}
export async function runApiTestBatchProcess({files,cwd,env,timeoutMs,testNamePattern,label,stdout,stderr}){
 let closed=Promise.resolve(),collector,child;
 const args=['--test','--test-concurrency=1',...(testNamePattern?['--test-name-pattern',testNamePattern]:[]),...files];
 const spawnCaptured=(command,arguments_,options)=>{
  child=spawn(command,arguments_,{...options,stdio:['ignore','pipe','pipe']});
  collector=createApiTestSummaryCollector({label,write:s=>stdout.write(s)});
  child.stdout.on('data',chunk=>collector.push(chunk));child.stderr.on('data',chunk=>stderr.write(chunk));
  closed=new Promise(resolve=>child.once('close',resolve));return child;
 };
 const code=await runChildWithTimeout(process.execPath,args,{cwd,env,timeoutMs,spawnChild:spawnCaptured,onTimeout:()=>stderr.write('API batch coordinator exceeded its time limit; pending batches will not be claimed complete.\n')});
 const outputComplete=await closeWithin(closed,6000);
 if(!outputComplete){child?.stdout?.destroy();child?.stderr?.destroy();}
 return{code,summary:collector?.finish()??null,outputComplete,pid:child?.pid,arguments:args};
}
async function writeDefaultProgress(directory,value){
 assert.ok(typeof directory==='string'&&directory);const file=path.join(directory,'api-test-file-batches.json'),temp=file+'.tmp';await writeFile(temp,JSON.stringify(value,null,2),{mode:0o600});await rename(temp,file);
}
export async function runApiTestBatches(files,{cwd,env,timeoutMs=DEFAULT_API_TEST_TIMEOUT_MS,batchSize=DEFAULT_API_TEST_BATCH_SIZE,testNamePattern,evidenceDirectory,stdout=process.stdout,stderr=process.stderr,writeProgress=value=>writeDefaultProgress(evidenceDirectory,value),runBatch=runApiTestBatchProcess,now=()=>performance.now()}={}){
 const plan=planApiTestBatches(files,batchSize);assert.ok(Number.isSafeInteger(timeoutMs)&&timeoutMs>0);assert.ok(Number.isSafeInteger(plan.length*(timeoutMs+11000)));
 const state={selectedFiles:files.map(f=>path.basename(f)),batchSize,concurrency:1,coordinatorTimeoutMs:timeoutMs,coordinatorBudgetUpperBoundMs:plan.length*(timeoutMs+11000),sameDatabaseEnvironmentAcrossBatches:true,namePatternUsed:Boolean(testNamePattern),batches:plan.map((v,i)=>({index:i+1,files:v.map(f=>path.basename(f)),state:'pending'})),aggregate:Object.fromEntries(fields.map(k=>[k,0])),complete:false,exitCode:1,productionEvidence:false};
 let failure=0,countsKnown=true;const begin=now();await writeProgress(state);
 for(let i=0;i<plan.length;i++){
  const row=state.batches[i],start=now();row.state='running';await writeProgress(state);stdout.write(`API test batch ${i+1}/${plan.length}: ${row.files.length} files; same database; coordinator limit ${timeoutMs}ms.\n`);
  let result;try{result=await runBatch({files:plan[i],cwd,env,timeoutMs,testNamePattern,label:`${i+1}/${plan.length}`,stdout,stderr});}catch{row.state='unknown';row.exitCode=1;countsKnown=false;failure=1;stderr.write('API batch coordinator did not produce a verifiable result.\n');await writeProgress(state);break;}
  row.durationMs=Math.max(0,now()-start);row.exitCode=result.code;if(Number.isSafeInteger(result.pid))row.pid=result.pid;if(Array.isArray(result.arguments))row.arguments=[...result.arguments];row.outputComplete=result.outputComplete===true;row.summaryVerified=validSummary(result.summary);
  if(row.summaryVerified){row.summary=Object.fromEntries(fields.map(k=>[k,result.summary[k]]));for(const key of fields){state.aggregate[key]+=row.summary[key];assert.ok(Number.isSafeInteger(state.aggregate[key]));}}
  else countsKnown=false;
  const codeValid=Number.isSafeInteger(result.code)&&result.code>=0;
  if(!codeValid||!row.outputComplete||!row.summaryVerified){row.state='incomplete';failure=result.code===124?124:1;await writeProgress(state);break;}
  if(result.code===124||row.summary.cancelled>0){row.state='cancelled';failure=result.code===124?124:1;await writeProgress(state);break;}
  if(result.code===0&&row.summary.fail>0){row.state='inconsistent';failure=1;await writeProgress(state);break;}
  row.state='finished';if(result.code!==0||row.summary.fail>0)failure=1;await writeProgress(state);
 }
 state.complete=state.batches.every(b=>b.state==='finished'&&b.summaryVerified&&b.outputComplete);
 state.exitCode=state.complete?(failure?1:0):(failure||1);state.durationMs=Math.max(0,now()-begin);state.countsKnown=countsKnown;await writeProgress(state);
 stdout.write(`API test file execution complete: ${state.complete}; ${state.batches.filter(b=>b.state==='finished').length}/${plan.length} coordinators finished.\n`);
 if(countsKnown){for(const key of fields)stdout.write(`ℹ ${key} ${state.aggregate[key]}\n`);stdout.write(`ℹ duration_ms ${state.durationMs}\n`);}else stderr.write('API total counts are unknown because a coordinator summary was incomplete.\n');
 return state;
}
