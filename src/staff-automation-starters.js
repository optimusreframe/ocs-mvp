import {AUTOMATION_STARTER_TEMPLATES,createAutomationDraftFromStarter} from './automation-starter-catalog.js';
import {AUTOMATION_EVENT_FIELDS} from './automation-event-catalog.js';
import {validateAutomationRule} from '../packages/ocs-domain/src/automation-rules.js';

// Presentation translations only. Business definitions come from the shared catalog.
const english=Object.freeze({
 'new-claim-intake-review':Object.freeze({name:'New claim intake review',description:'When a claim enters intake, propose an internal task to review its initial information.',action:'Review initial claim information'}),
 'claim-stage-review-preparation':Object.freeze({name:'Prepare claim review',description:'When a claim moves to review, propose a task to check documents and next steps.',action:'Check documents and next steps'}),
 'high-priority-task-human-review':Object.freeze({name:'Review a high-priority claim task',description:'For a new high-priority claim task, prepare an internal notice for human review.',action:'Prepare an internal notice about the high-priority task for human review.'}),
 'blocked-task-follow-up':Object.freeze({name:'Follow up a blocked claim task',description:'When a claim task becomes blocked, propose an internal call note for the team to review.',action:'Prepare an internal call note to review the blockage and agree on the next step.'}),
});
export function staffAutomationStarterCards(){return Object.freeze(AUTOMATION_STARTER_TEMPLATES.map(t=>{
 const en=english[t.id];if(!en)throw TypeError('Starter translation is unavailable.');
 return Object.freeze({id:t.id,name:Object.freeze({es:t.name,en:en.name}),description:Object.freeze({es:t.description,en:en.description}),trigger:t.trigger,claimTaskOnly:t.trigger.startsWith('task.')&&t.actions.some(a=>a.type!=='create_task_draft')});
}));}
export function prepareStaffAutomationStarter(templateId,{language='es'}={}){
 if(!['es','en'].includes(language))throw TypeError('Starter language is unavailable.');
 const en=english[templateId],draft=createAutomationDraftFromStarter(templateId,{id:'staff-starter-preview',now:0,knownFields:AUTOMATION_EVENT_FIELDS});
 if(!en||!draft)throw TypeError('Starter is unavailable.');
 const conditions=draft.conditions.map(c=>({...c,value:Array.isArray(c.value)?[...c.value]:c.value}));
 // Claim communications were the scope of these original templates. Express it
 // explicitly now that Tasks can also belong directly to an agency or client.
 if(draft.trigger.startsWith('task.')&&draft.actions.some(a=>a.type!=='create_task_draft'))conditions.push({field:'parentType',operator:'eq',value:'claim'});
 const actions=draft.actions.map(a=>({...a,...(language==='en'?(a.type==='create_task_draft'?{title:en.action}:{summary:en.action}):{})}));
 const rule=validateAutomationRule({id:'staff-starter-preview',agencyId:'staff-starter-preview',version:1,status:'draft',name:language==='en'?en.name:draft.name,trigger:draft.trigger,conditions,actions});
 return Object.freeze(Object.fromEntries(['name','trigger','conditions','actions'].map(k=>[k,rule[k]])));
}
