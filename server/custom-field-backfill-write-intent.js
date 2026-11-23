import{createAgencyDraftWriteIntentEngine,agencyDraftWriteSchemas}from'./agency-draft-write-intent.js';
const engine=createAgencyDraftWriteIntentEngine('customFieldBackfill');
export const customFieldBackfillWriteKind=engine.kindForOperation,readCustomFieldBackfillWriteIntent=engine.read,sealCustomFieldBackfillWriteIntent=engine.seal,createCustomFieldBackfillWriteIntentResolver=engine.createResolver;
export const customFieldBackfillWriteSchemas=(object,uuid)=>agencyDraftWriteSchemas(object,uuid,{kinds:['create','submit','decide','cancel']});
