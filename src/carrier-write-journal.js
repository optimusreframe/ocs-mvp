import{carrierWriteReference,prepareCarrierCommand}from'./staff-carrier-sdk.js';
import{createCatalogWriteJournal,createCatalogWriteBarrier,catalogCommandDigest}from'./catalog-write-journal.js';
export const createCarrierWriteJournal=options=>createCatalogWriteJournal(options,{reference:carrierWriteReference,prefix:'ocs.carrier-write.v1:',code:'CARRIER_WRITE_STORAGE'});
export const createCarrierWriteBarrier=createCatalogWriteBarrier;
export const carrierCommandDigest=(command,options={})=>catalogCommandDigest(command,{...options,prepare:prepareCarrierCommand,domain:'ocs.carrier-command.v1'});
