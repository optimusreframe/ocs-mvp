import {projectAutomationRule,projectAutomationPreview,snapshotAutomationValue as snapshot} from './staff-automation-sdk.js';
import {closedAssetObject as closed} from './staff-client-asset-sdk.js';
import {normalizeAutomationEvent,dryRunAutomationRule} from '../packages/ocs-domain/src/automation-rules.js';
const commands=new WeakSet(),bad=()=>{throw TypeError('Automation preview data could not be verified.');};
export function prepareStaffAutomationPreview(agencyId,rule,event){
 const current=projectAutomationRule(rule,agencyId);if(!['draft','active'].includes(current.status))bad();const input=snapshot(event);if(!closed(input,['eventId','eventType','data']))bad();
 const normalized=normalizeAutomationEvent({id:input.eventId,agencyId,type:input.eventType,data:input.data});
 const body=Object.freeze({eventId:normalized.id,eventType:normalized.type,data:normalized.data});
 const command=Object.freeze({agencyId,rule:current,body});commands.add(command);return command;
}
export function projectStaffAutomationPreview(raw,command){
 if(!commands.has(command))bad();const row=snapshot(raw);if(!closed(row,['ruleId','ruleVersion','matched','reason','proposals','executionEnabled','run'])||row.ruleId!==command.rule.id||row.ruleVersion!==command.rule.version||row.executionEnabled!==false)bad();
 const evaluated=dryRunAutomationRule({id:command.rule.id,agencyId:command.agencyId,version:command.rule.version,name:command.rule.name,status:command.rule.status,trigger:command.rule.trigger,conditions:command.rule.conditions,actions:command.rule.actions},{id:command.body.eventId,agencyId:command.agencyId,type:command.body.eventType,data:command.body.data},{previewDraft:true});
 const expected=evaluated.proposals.map(v=>({...v,status:'preview_only',externalEffect:'none'}));
 if(row.matched!==evaluated.matched||row.reason!==evaluated.reason||row.proposals.length!==expected.length)bad();
 const canonical=v=>JSON.stringify(v,(_,value)=>value&&typeof value==='object'&&!Array.isArray(value)?Object.fromEntries(Object.keys(value).sort().map(k=>[k,value[k]])):value);
 if(canonical(row.proposals)!==canonical(expected))bad();
 const run=projectAutomationPreview(row.run,command.rule.id);if(run.ruleVersion!==command.rule.version||run.ruleName!==command.rule.name||run.eventType!==command.body.eventType||run.matched!==row.matched||run.reason!==row.reason||run.proposalCount!==row.proposals.length)bad();
 return Object.freeze({...row,proposals:Object.freeze(row.proposals),run});
}
export function createStaffAutomationPreviewSdk({agencyId,write}={}){
 if(typeof write!=='function')bad();return Object.freeze({prepare:(rule,event)=>prepareStaffAutomationPreview(agencyId,rule,event),async execute(command){if(!commands.has(command)||command.agencyId!==agencyId)bad();return projectStaffAutomationPreview(await write('/v1/agency/automation-rules/'+command.rule.id+'/dry-run',{method:'POST',headers:{'if-match':'"'+command.rule.version+'"'},body:command.body,entity:'automation-rule'}),command);}});
}
