import {sharedEntity,sharedId,sharedVersion,sharedPublicationInput,sharedGrantInput} from './staff-shared-view-record.js';
export {createSharedViewJournal} from './staff-personal-view-journal.js';
async function digest(value){const canonical=JSON.stringify(value),bytes=await globalThis.crypto.subtle.digest('SHA-256',new TextEncoder().encode(canonical));return [...new Uint8Array(bytes)].map(v=>v.toString(16).padStart(2,'0')).join('');}
export function sharedPublicationDigest(entityType,fields){const entity=sharedEntity(entityType),body=sharedPublicationInput(entity,fields);return digest({operation:'publication',entityType:entity,body});}
export function sharedGrantDigest(entityType,viewId,version,fields){const entity=sharedEntity(entityType),parent=sharedId(viewId),expected=sharedVersion(version),body=sharedGrantInput(fields);return digest({operation:'grant',entityType:entity,viewId:parent,version:expected,body});}
