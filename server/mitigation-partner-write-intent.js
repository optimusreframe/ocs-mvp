import {createAgencyDraftWriteIntentEngine,agencyDraftWriteSchemas} from './agency-draft-write-intent.js';
const engine=createAgencyDraftWriteIntentEngine('mitigationPartner');
export const mitigationPartnerWriteKind=engine.kindForOperation,readMitigationPartnerWriteIntent=engine.read,sealMitigationPartnerWriteIntent=engine.seal,createMitigationPartnerWriteIntentResolver=engine.createResolver;
export const mitigationPartnerWriteSchemas=(object,uuid)=>agencyDraftWriteSchemas(object,uuid);
