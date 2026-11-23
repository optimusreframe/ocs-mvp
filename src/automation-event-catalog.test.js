import assert from 'node:assert/strict';
import test from 'node:test';
import { readFileSync } from 'node:fs';
import { AUTOMATION_EVENT_FIELDS as fields, AUTOMATION_EVENT_OPTIONS as options } from './automation-event-catalog.js';
import { parseAutomationBrowserForm, createAutomationBrowserVersionSnapshot, createAutomationDraftFromVersion } from './automation-browser-form.js';
import { previewAutomationRule, decideAutomationReviewProposal } from './automation-run-engine.js';
import { writeAutomationBrowserDemo, readAutomationBrowserDemo } from './browser-workflow-demo-storage.js';
import { normalizeAutomationEvent, validateAutomationRule } from '../packages/ocs-domain/src/automation-rules.js';

const storage = () => { const values=new Map();return {getItem:key=>values.get(key)??null,setItem:(key,value)=>values.set(key,value)}; };
const ruleFor = (trigger, condition) => {
  const parsed=parseAutomationBrowserForm({name:`Synthetic ${trigger}`,trigger,knownFields:fields,conditionsText:condition,actionsText:'task|normal|Synthetic review'});
  assert.equal(parsed.ok,true);return {id:`rule-${trigger}`,status:'draft',version:1,createdAt:10,updatedAt:10,...parsed.value};
};

test('shared authoring fields match all six domain events and accept each field in every operator', () => {
  assert.deepEqual(options.map(([trigger])=>trigger),Object.keys(fields));assert.equal(options.length,6);
  for(const [trigger,eventFields] of Object.entries(fields))for(const field of eventFields)for(const operator of ['eq','neq','in','not_in']){
    const rule=ruleFor(trigger,`${field}|${operator}|synthetic`);
    assert.doesNotThrow(()=>validateAutomationRule({id:rule.id,agencyId:'agency-synthetic',version:1,name:rule.name,status:rule.status,trigger,conditions:rule.conditions,actions:rule.actions}));
  }
  for(const file of ['automation-browser-demo-view.js','browser-workflow-demo-storage.js','full-demo.js'])assert.match(readFileSync(new URL(file,import.meta.url),'utf8'),/import \{[^\n]*AUTOMATION_EVENT_FIELDS[^\n]*\} from '.\/automation-event-catalog.js'/);
  assert.throws(()=>fields['task.assigned'].push('unknown'),TypeError);
});

test('all six simulations persist rule, historical version, run and reviewed proposal without external effects', () => {
  for(const trigger of Object.keys(fields)){
    const condition=trigger.startsWith('task.')?'parentType|eq|claim':trigger==='claim.created'?'stage|eq|intake':'toStage|eq|review';
    const rule=ruleFor(trigger,condition),preview=previewAutomationRule(rule,{runId:`run-${trigger}`,now:20});
    assert.equal(preview.matched,true);assert.equal(preview.executionEnabled,false);assert.equal(preview.externalEffects,0);assert.equal(preview.proposals.length,1);
    assert.doesNotThrow(()=>normalizeAutomationEvent({id:preview.run.id,agencyId:'agency-synthetic',type:trigger,data:preview.event}));
    const history=createAutomationBrowserVersionSnapshot(rule,{id:`version-${trigger}`,createdAt:25,reason:'copy'});
    const proposal=decideAutomationReviewProposal(preview.proposals[0],'approve',30);
    const snapshot={items:[rule],versions:[history],runs:[preview.run],proposals:[proposal]},store=storage();
    writeAutomationBrowserDemo(store,'agency-a',snapshot);
    assert.deepEqual(readAutomationBrowserDemo(store,'agency-a'),{...snapshot,invalid:false,legacy:false});
    assert.deepEqual(readAutomationBrowserDemo(store,'agency-b').items,[]);
    const restored=createAutomationDraftFromVersion(history,{id:`restored-${trigger}`,now:40,knownFields:fields});
    assert.equal(restored.trigger,trigger);assert.deepEqual(restored.conditions,rule.conditions);assert.equal(restored.status,'draft');assert.equal(restored.version,1);
    assert.equal(proposal.appliedTaskId,undefined);
    const mismatch=ruleFor(trigger,trigger.startsWith('task.')?'parentType|eq|client':`${fields[trigger][0]}|eq|not-the-fixture`);
    assert.equal(previewAutomationRule(mismatch,{runId:`miss-${trigger}`,now:50}).proposals.length,0);
  }
});

test('storage preserves old four-event history without backfill and rejects mixed parents and wrong fields', () => {
  for(const trigger of Object.keys(fields).slice(0,4)){
    const rule=ruleFor(trigger,`${fields[trigger][0]}|neq|different`),preview=previewAutomationRule(rule,{runId:`old-${trigger}`,now:20});
    const event={...preview.run.event};delete event.parentType;
    const snapshot={items:[rule],versions:[],runs:[{...preview.run,event}],proposals:preview.proposals},store=storage();
    writeAutomationBrowserDemo(store,'a',snapshot);assert.deepEqual(readAutomationBrowserDemo(store,'a').runs[0].event,event);
    assert.throws(()=>writeAutomationBrowserDemo(store,'a',{...snapshot,runs:[{...preview.run,event:{...event,unsupported:'bad'}}]}),/valid agency-scoped/);
  }
  for(const parentType of ['claim','client','agency']){
    const rule=ruleFor('task.assigned','priority|eq|normal'),preview=previewAutomationRule(rule,{runId:`parents-${parentType}`,now:20}),event={...preview.event,parentType};
    delete event.claimId;if(parentType==='claim')event.claimId='CLM-DEMO-101';if(parentType==='client')event.clientId='CLI-DEMO-101';
    const snapshot={items:[rule],versions:[],runs:[{...preview.run,event}],proposals:[]},store=storage();
    writeAutomationBrowserDemo(store,'a',snapshot);assert.deepEqual(readAutomationBrowserDemo(store,'a').runs[0].event,event);
    assert.throws(()=>writeAutomationBrowserDemo(store,'a',{...snapshot,runs:[{...preview.run,event:{...event,parentType:'invalid'}}]}),/valid agency-scoped/);
    assert.throws(()=>writeAutomationBrowserDemo(store,'a',{...snapshot,runs:[{...preview.run,event:{...event,claimId:'claim',clientId:'client'}}]}),/valid agency-scoped/);
  }
});
