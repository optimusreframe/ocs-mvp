import assert from 'node:assert/strict';
import test from 'node:test';
import { dryRunAutomationRule } from '../packages/ocs-domain/src/automation-rules.js';
import { AUTOMATION_STARTER_TEMPLATES, createAutomationDraftFromStarter } from './automation-starter-catalog.js';

const knownFields={
  'claim.created':['claimId','stage','lossType','region'],
  'claim.stage_changed':['claimId','fromStage','toStage'],
  'task.created':['taskId','claimId','priority','status'],
  'task.status_changed':['taskId','claimId','fromStatus','toStatus','priority'],
};
const sampleEvents={
  'claim.created':{claimId:'claim-synthetic-1',stage:'intake',lossType:'water',region:'FL'},
  'claim.stage_changed':{claimId:'claim-synthetic-2',fromStage:'intake',toStage:'review'},
  'task.created':{taskId:'task-synthetic-1',claimId:'claim-synthetic-1',priority:'high',status:'open'},
  'task.status_changed':{taskId:'task-synthetic-2',claimId:'claim-synthetic-2',fromStatus:'open',toStatus:'blocked',priority:'normal'},
};

test('starter catalog creates validated editable tenant drafts for supported OCS events',()=>{
  assert.equal(AUTOMATION_STARTER_TEMPLATES.length,4);
  assert.equal(new Set(AUTOMATION_STARTER_TEMPLATES.map(template=>template.id)).size,4);
  for(const [index,template] of AUTOMATION_STARTER_TEMPLATES.entries()){
    const draft=createAutomationDraftFromStarter(template.id,{id:`starter-draft-${index+1}`,now:1000+index,knownFields});
    assert.ok(draft,`${template.id} creates a draft`);
    assert.equal(draft.status,'draft');
    assert.equal(draft.version,1);
    assert.equal(draft.draftId,`starter-draft-${index+1}`);
    assert.equal(draft.starterTemplateId,template.id);
    assert.equal(Object.hasOwn(draft,'id'),false,'the local draft identity cannot make the API treat this as an existing rule');
    assert.ok(draft.conditions.every(condition=>knownFields[template.trigger].includes(condition.field)));
    const result=dryRunAutomationRule({id:`rule-${index+1}`,agencyId:'synthetic-agency',version:draft.version,name:draft.name,status:draft.status,trigger:draft.trigger,conditions:draft.conditions,actions:draft.actions},
      {id:`event-${index+1}`,agencyId:'synthetic-agency',type:template.trigger,data:sampleEvents[template.trigger]},
      {previewDraft:true});
    assert.equal(result.matched,true,`${template.id} sample event matches`);
    assert.ok(result.proposals.every(proposal=>proposal.status==='preview_only'&&proposal.externalEffect==='none'));
  }
});

test('starter catalog supports task drafts and human-reviewed actions only',()=>{
  for(const template of AUTOMATION_STARTER_TEMPLATES){
    assert.ok(template.actions.length>=1&&template.actions.length<=5);
    for(const action of template.actions){
      assert.ok(['create_task_draft','request_human_approval'].includes(action.type));
      if(action.type==='request_human_approval')assert.ok(['email_draft','call_note'].includes(action.actionType));
    }
  }
  assert.equal(createAutomationDraftFromStarter('unknown',{id:'unused',knownFields}),null);
});
