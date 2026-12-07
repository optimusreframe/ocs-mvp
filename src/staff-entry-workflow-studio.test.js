import test from 'node:test';
import assert from 'node:assert/strict';
import {mountStaffEntryWorkflowStudio} from './staff-entry-workflow-studio.js';
import {hasStaffWorkflowManagement} from './staff-workflow-access.js';
import {sharedDocument,sharedText,waitShared} from './staff-shared-view-dom-fixture.js';
import {workflowAuth,wfDeferred} from './staff-workflow-test-fixture.js';

function harness(t,{caps=['workflows.manage'],deferSdk=false}={}){
  const doc=sharedDocument('en'),workspace=doc.createElement('div');workspace.ownerDocument=doc;doc.body.append(workspace);
  const context=workflowAuth(),calls={capabilities:0,lists:0,versions:0},gate=wfDeferred();let active=true;
  const sdk={async list(){calls.lists++;return{items:[],nextCursor:null}},async versions(){calls.versions++;return{items:[],nextCursor:null}}};
  const client={async workflows(){if(deferSdk)await gate.promise;return sdk},async readCapabilitiesSnapshot(){calls.capabilities++;return{role:context.selectedAgency.role,capabilities:[...caps]}}};
  const mounted=mountStaffEntryWorkflowStudio({workspace,client,current:()=>active,getContext:()=>context,onSessionExpired:()=>{},getStorage:()=>null});
  t.after(async()=>{active=false;(await mounted).dispose()});
  return{doc,workspace,context,calls,gate,setActive(value){active=value},mounted,text:()=>sharedText(workspace)};
}

test('Workflow Studio navigation uses its own capability even when agency profile reading is unavailable',()=>{
  assert.equal(hasStaffWorkflowManagement({role:'adjuster',capabilities:['workflows.manage']},'adjuster'),true);
  assert.equal(hasStaffWorkflowManagement({role:'adjuster',capabilities:['workflows.publish']},'adjuster'),false);
  assert.equal(hasStaffWorkflowManagement({role:'assistant',capabilities:['workflows.manage']},'adjuster'),false);
});

test('dedicated Staff entry mounts the authenticated Studio and reads only after manage is verified',async t=>{
  const h=harness(t),view=await h.mounted;
  await waitShared(()=>view.studio.reader.view().authorized&&!view.studio.reader.view().loadingDrafts&&!view.studio.reader.view().loadingVersions);
  assert.equal(h.workspace.querySelectorAll('[data-staff-workflow-studio]').length,1);
  assert.equal(h.calls.lists,1);assert.equal(h.calls.versions,1);assert.ok(h.calls.capabilities>=3);
  assert.match(h.text(),/Workflow Studio/);
});

test('dedicated Staff entry with no manage permission stays within Studio without reading configuration',async t=>{
  const h=harness(t,{caps:[]}),view=await h.mounted;
  await waitShared(()=>!view.studio.reader.view().checking);
  assert.equal(view.studio.reader.view().authorized,false);
  assert.equal(h.calls.lists,0);assert.equal(h.calls.versions,0);
  assert.match(h.text(),/unavailable to this role/);
});

test('a stale asynchronous Studio entry cannot mount after the user navigates away',async t=>{
  const h=harness(t,{deferSdk:true}),pending=h.mounted;
  h.setActive(false);h.gate.resolve();const view=await pending;
  assert.equal(h.workspace.querySelectorAll('[data-staff-workflow-studio]').length,0);
  view.dispose();
});
