import{createAgencyDraftWriteIntentEngine,agencyDraftWriteSchemas}from'./agency-draft-write-intent.js';
const engine=createAgencyDraftWriteIntentEngine('automationRule');
export const automationRuleWriteKind=engine.kindForOperation,readAutomationRuleWriteIntent=engine.read,sealAutomationRuleWriteIntent=engine.seal,createAutomationRuleWriteIntentResolver=engine.createResolver;
export const automationRuleWriteSchemas=(object,uuid)=>agencyDraftWriteSchemas(object,uuid,{kinds:['create','update','rollback']});
