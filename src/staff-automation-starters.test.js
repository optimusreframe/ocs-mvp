import test from 'node:test';import assert from 'node:assert/strict';
import {AUTOMATION_STARTER_TEMPLATES} from './automation-starter-catalog.js';
import {prepareStaffAutomationStarter,staffAutomationStarterCards} from './staff-automation-starters.js';
import {dryRunAutomationRule} from '../packages/ocs-domain/src/automation-rules.js';
test('Staff starters reuse all shared templates, produce immutable create fields and cannot choose an existing identity or active state',()=>{
 const before=JSON.stringify(AUTOMATION_STARTER_TEMPLATES),cards=staffAutomationStarterCards();assert.deepEqual(cards.map(v=>v.id),AUTOMATION_STARTER_TEMPLATES.map(v=>v.id));assert.ok(Object.isFrozen(cards));
 for(const template of AUTOMATION_STARTER_TEMPLATES){const fields=prepareStaffAutomationStarter(template.id);assert.deepEqual(Object.keys(fields),['name','trigger','conditions','actions']);assert.equal(fields.name,template.name);assert.equal(fields.trigger,template.trigger);assert.deepEqual(fields.actions,template.actions);assert.deepEqual(fields.conditions.slice(0,template.conditions.length),template.conditions);assert.ok(Object.isFrozen(fields.actions[0]));assert.throws(()=>{fields.name='mutated';});const edit=structuredClone(fields);edit.actions[0].title='caller edit';assert.equal(JSON.stringify(AUTOMATION_STARTER_TEMPLATES),before);assert.notDeepEqual(prepareStaffAutomationStarter(template.id),edit);}
 assert.equal(JSON.stringify(AUTOMATION_STARTER_TEMPLATES),before);assert.throws(()=>prepareStaffAutomationStarter('unknown'));assert.throws(()=>prepareStaffAutomationStarter(cards[0].id,{language:'fr'}));
});
test('Staff starter language is selected once for editable content without translating business fields or duplicating definitions',()=>{
 for(const card of staffAutomationStarterCards()){const es=prepareStaffAutomationStarter(card.id),en=prepareStaffAutomationStarter(card.id,{language:'en'});assert.notEqual(en.name,es.name);assert.equal(en.name,card.name.en);assert.deepEqual(en.conditions,es.conditions);assert.equal(en.actions[0].type,es.actions[0].type);assert.equal(en.actions[0].actionType,es.actions[0].actionType);assert.equal(en.trigger,es.trigger);assert.notEqual(en.actions[0].title??en.actions[0].summary,es.actions[0].title??es.actions[0].summary);}
});
test('Communication starters constrain matching to claim Tasks and remain human-review proposals without external effects',()=>{
 for(const card of staffAutomationStarterCards().filter(v=>v.claimTaskOnly)){const fields=prepareStaffAutomationStarter(card.id),rule={id:'synthetic-rule',agencyId:'synthetic-agency',version:1,status:'draft',...fields};
  for(const parentType of ['claim','client','agency']){const event={id:'synthetic-event',agencyId:rule.agencyId,type:rule.trigger,data:{taskId:'synthetic-task',parentType,priority:'high',...(parentType==='claim'?{claimId:'synthetic-claim'}:parentType==='client'?{clientId:'synthetic-client'}:{}),...(rule.trigger==='task.created'?{status:'open'}:{fromStatus:'open',toStatus:'blocked'})}},preview=dryRunAutomationRule(rule,event,{previewDraft:true});assert.equal(preview.matched,parentType==='claim');if(parentType==='claim'){assert.equal(preview.proposals[0].status,'preview_only');assert.equal(preview.proposals[0].externalEffect,'none');}else assert.equal(preview.proposals.length,0);}
 }
});
