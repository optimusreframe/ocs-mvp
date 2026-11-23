import{mitigationPartnerWriteReference,prepareMitigationPartnerCommand}from'./staff-mitigation-partner-sdk.js';
import{createCatalogWriteJournal,createCatalogWriteBarrier,catalogCommandDigest}from'./catalog-write-journal.js';
export const createMitigationPartnerWriteJournal=options=>createCatalogWriteJournal(options,{reference:mitigationPartnerWriteReference,prefix:'ocs.mitigation-partner-write.v1:',code:'MITIGATION_PARTNER_WRITE_STORAGE'});
export const createMitigationPartnerWriteBarrier=createCatalogWriteBarrier;
export const mitigationPartnerCommandDigest=(command,options={})=>catalogCommandDigest(command,{...options,prepare:prepareMitigationPartnerCommand,domain:'ocs.mitigation-partner-command.v1'});
