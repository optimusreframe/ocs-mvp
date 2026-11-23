import assert from 'node:assert/strict';
import test from 'node:test';
import { validateWorkflowDraft } from '../src/index.js';

const workflow={name:'Water loss intake',initialStage:'intake',stages:[{key:'intake',label:'Intake'},{key:'review',label:'Review'}],transitions:[{key:'submit_for_review',from:'intake',to:'review',requiredDocumentTypes:['estimate']}]};

test('workflow proposal normalizes its graph and document gates',()=>{
  assert.deepEqual(validateWorkflowDraft({...workflow,name:'  Water loss intake  '}),{...workflow,name:'Water loss intake'});
});

test('workflow proposal rejects duplicate, dangling, and self-referencing graph nodes',()=>{
  for(const invalid of [
    {...workflow,stages:[...workflow.stages,{key:'intake',label:'Duplicate'}]},
    {...workflow,initialStage:'missing'},
    {...workflow,transitions:[{key:'bad',from:'intake',to:'outside'}]},
    {...workflow,transitions:[{key:'bad',from:'intake',to:'intake'}]},
    {...workflow,transitions:[...workflow.transitions,{key:'submit_for_review',from:'review',to:'intake'}]},
    {...workflow,transitions:[{...workflow.transitions[0],requiredDocumentTypes:['bad type']}]},
  ])assert.throws(()=>validateWorkflowDraft(invalid),{code:'VALIDATION_ERROR'});
});
