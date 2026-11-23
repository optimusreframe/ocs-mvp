import {assertPrivateStorageKey} from '../documents/private-storage.js';
import {withPooledTransaction} from './pooled-transaction.js';
const uuid='[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}';
const documentKey=new RegExp('^('+uuid+')/'+uuid+'/[a-f0-9]{64}\\.quarantine(?:\\.'+uuid+'\\.tmp)?$');
const exportKey=new RegExp('^('+uuid+')/exports/'+uuid+'\\.csv$');
export function storageReferenceScope({agencyId,storageKey}={}){
 const match=typeof storageKey==='string'&&(documentKey.exec(storageKey)||exportKey.exec(storageKey));
 if(!match||typeof agencyId!=='string'||!/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(agencyId)||match[1].toLowerCase()!==agencyId.toLowerCase())throw new TypeError('A recognized tenant storage reference is required.');
 return{agencyId:agencyId.toLowerCase(),dataClass:exportKey.test(storageKey)?'claim_export':'document_blob',storageKey};
}
/** Acquire before parent/Document row locks; a later object lock is reentrant. */
export async function lockStorageReferenceClass(database,{agencyId,dataClass}={}){
 if(typeof database?.query!=='function'||typeof agencyId!=='string'||!/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(agencyId)||!['document_blob','claim_export'].includes(dataClass))throw new TypeError('A tenant storage class is required.');
 await database.query('SELECT pg_advisory_xact_lock(hashtextextended($1,0))',[agencyId.toLowerCase()+':'+dataClass]);
}
/** Read an existing immutable private reference, including reviewed legacy keys.
 * This grants no writer/removal authority; those retain storageReferenceScope. */
export async function lockPrivateStorageReferenceRead(database,{agencyId,storageKey}={}){
 assertPrivateStorageKey(storageKey);
 await lockStorageReferenceClass(database,{agencyId,dataClass:'document_blob'});
 await database.query('SELECT pg_advisory_xact_lock(hashtextextended($1,0))',['ocs-storage-reference:'+storageKey]);
}
/** The caller must keep its tenant transaction open through IO and reference commit. */
export async function lockStorageReference(database,input){
 if(typeof database?.query!=='function')throw new TypeError('A storage reference transaction is required.');const {agencyId,dataClass,storageKey}=storageReferenceScope(input);
 await lockStorageReferenceClass(database,{agencyId,dataClass});
 await database.query('SELECT pg_advisory_xact_lock(hashtextextended($1,0))',['ocs-storage-reference:'+storageKey]);
}
export async function storageReferenceRemovalAllowed(database,input){
 const {agencyId,storageKey}=storageReferenceScope(input);const result=await database.query('SELECT app_storage_reference_removal_allowed($1::uuid,$2::text) AS allowed',[agencyId,storageKey]);
 if(typeof result.rows?.[0]?.allowed!=='boolean')throw new Error('Storage references could not be verified.');return result.rows[0].allowed;
}
/** Only call after the original transaction is known rolled back, never on an uncertain COMMIT. */
export async function removeUnreferencedStorageObject({pool,privateStorageAdapter,agencyId,storageKey}={}){
 storageReferenceScope({agencyId,storageKey});if(typeof privateStorageAdapter?.remove!=='function')throw new TypeError('A private storage removal adapter is required.');
 return withPooledTransaction(pool,async database=>{await database.query("SELECT set_config('ocs.agency_id',$1,true)",[agencyId]);if(!await storageReferenceRemovalAllowed(database,{agencyId,storageKey}))return false;await privateStorageAdapter.remove({storageKey});return true;});
}
