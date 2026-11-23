import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const source=readFileSync(new URL('./full-demo.js',import.meta.url),'utf8');
const loader=source.slice(source.indexOf('async function loadLocalAutomationScheduledActions('),source.indexOf('\nasync function loadLocalAutomationSchedulerMetrics('));

function fixture(){
  const workspace={context:'synthetic-agency-a',scheduledStatus:'all',scheduledActions:[{id:'previous-result',status:'queued'}],
    scheduledCursor:'previous-cursor',scheduledRequest:0,scheduledLoading:false,scheduledError:''};
  const requests=[];
  const dependencies={localAutomationWorkspace:workspace,localApiDemoActor:()=> 'admin-demo',localApiHasCapability:()=>true,
    localAutomationContext:()=> 'synthetic-agency-a',renderLocalAutomationRules(){},localApiErrorMessage:()=> 'Synthetic request failed',
    localApiFetch(url){return new Promise((resolve,reject)=>{requests.push({url,reject,fail:status=>resolve({ok:false,status,json:async()=>({})}),resolve:(items,nextCursor=null)=>resolve({ok:true,json:async()=>({items,nextCursor})})});})}};
  const run=new Function(...Object.keys(dependencies),`return (${loader})`)(...Object.values(dependencies));
  return{workspace,requests,run};
}

test('scheduled action filter changes start a new query and discard the previous response resolved last',async()=>{
  const {workspace,requests,run}=fixture();
  const first=run();
  workspace.scheduledStatus='cancelled';workspace.scheduledCursor=null;
  const second=run();
  assert.equal(requests.length,2,'the enabled filter must not silently discard a newer selection');
  assert.equal(workspace.scheduledActions.length,0,'rows from the previous filter are hidden while the new query loads');
  assert.match(requests[1].url,/status=cancelled/);
  requests[1].resolve([{id:'cancelled-action',status:'cancelled'}],'cancelled-cursor');
  await second;
  requests[0].resolve([{id:'late-queued-action',status:'queued'}],'all-cursor');
  await first;
  assert.deepEqual(workspace.scheduledActions,[{id:'cancelled-action',status:'cancelled'}]);
  assert.equal(workspace.scheduledCursor,'cancelled-cursor');
  assert.equal(workspace.scheduledLoading,false);
  assert.equal(workspace.scheduledError,'');
});

test('duplicate refreshes for the same scheduled action filter share the pending read',async()=>{
  const {workspace,requests,run}=fixture();
  const first=run();
  await run();
  assert.equal(requests.length,1);
  requests[0].resolve([{id:'queued-action',status:'queued'}]);
  await first;
  assert.deepEqual(workspace.scheduledActions,[{id:'queued-action',status:'queued'}]);
});

test('an older scheduled query failure cannot clear the loading state or expose an error under a newer filter',async()=>{
  const {workspace,requests,run}=fixture();
  const first=run();
  workspace.scheduledStatus='failed';
  const second=run();
  requests[0].reject(new Error('Synthetic previous-filter failure'));
  await first;
  assert.equal(workspace.scheduledLoading,true,'the current filter is still loading');
  assert.equal(workspace.scheduledError,'','failure of the superseded filter is not shown');
  requests[1].resolve([{id:'failed-action',status:'failed'}]);
  await second;
  assert.deepEqual(workspace.scheduledActions,[{id:'failed-action',status:'failed'}]);
  assert.equal(workspace.scheduledLoading,false);
});

test('returning to the original scheduled filter does not revive its superseded request',async()=>{
  const {workspace,requests,run}=fixture();
  const first=run();
  workspace.scheduledStatus='queued';const second=run();
  workspace.scheduledStatus='all';const third=run();
  assert.equal(requests.length,3);
  requests[2].resolve([{id:'latest-all-result',status:'created'}],'latest-cursor');await third;
  requests[0].resolve([{id:'old-all-result',status:'queued'}],'old-cursor');await first;
  requests[1].resolve([{id:'queued-result',status:'queued'}]);await second;
  assert.deepEqual(workspace.scheduledActions,[{id:'latest-all-result',status:'created'}]);
  assert.equal(workspace.scheduledCursor,'latest-cursor');
});

test('a failed next scheduled page preserves loaded rows and retries the same cursor without duplicates',async()=>{
  const {workspace,requests,run}=fixture();
  const loaded=workspace.scheduledActions;
  const pending=run(true);
  requests[0].fail(503);await pending;
  assert.equal(workspace.scheduledActions,loaded,'temporary page failure preserves the visible page');
  assert.equal(workspace.scheduledCursor,'previous-cursor');
  assert.equal(workspace.scheduledErrorAppend,true,'Retry must request the failed next page');
  const retried=run(workspace.scheduledErrorAppend);
  assert.equal(requests[1].url,requests[0].url,'retry retains the exact bound query and cursor');
  requests[1].resolve([{id:'previous-result',status:'queued'},{id:'next-result',status:'created'}]);await retried;
  assert.deepEqual(workspace.scheduledActions.map(x=>x.id),['previous-result','next-result']);
  assert.equal(workspace.scheduledCursor,null);
  assert.equal(workspace.scheduledError,'');
  assert.equal(workspace.scheduledErrorAppend,false);
});

test('a denied next scheduled page clears previously loaded rows instead of offering a page retry',async()=>{
  for(const status of [401,403]){
    const {workspace,requests,run}=fixture();
    const pending=run(true);requests[0].fail(status);await pending;
    assert.deepEqual(workspace.scheduledActions,[]);
    assert.equal(workspace.scheduledCursor,null);
    assert.equal(workspace.scheduledErrorAppend,false);
  }
});
