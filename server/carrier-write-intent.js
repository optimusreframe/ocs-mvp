import{createAgencyDraftWriteIntentEngine,agencyDraftWriteSchemas}from'./agency-draft-write-intent.js';
const engine=createAgencyDraftWriteIntentEngine('carrier');
export const carrierWriteKind=engine.kindForOperation,readCarrierWriteIntent=engine.read,sealCarrierWriteIntent=engine.seal,createCarrierWriteIntentResolver=engine.createResolver;
export const carrierWriteSchemas=(object,uuid)=>agencyDraftWriteSchemas(object,uuid);
