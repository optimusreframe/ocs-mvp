import {createCatalogWriteJournal} from './catalog-write-journal.js';
import {importLifecycleReference} from './staff-import-lifecycle-sdk.js';
export const importLifecycleStorageCode='IMPORT_LIFECYCLE_STORAGE';
export const createStaffImportLifecycleJournal=options=>createCatalogWriteJournal(options,{reference:importLifecycleReference,prefix:'ocs.import-lifecycle.v1:',code:importLifecycleStorageCode});
