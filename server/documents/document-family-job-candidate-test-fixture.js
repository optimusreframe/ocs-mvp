import {generateKeyPairSync,randomUUID,sign} from 'node:crypto';
import {assertVerifiedTenantWorkerMatches,verifyTenantDeploymentManifestEnvelope} from '../tenant-deployment-manifest.js';
export const agencyId='11111111-1111-4111-8111-111111111111';
export const workerActorId='00000000-0000-4000-8000-000000000019';
const workerFields=['documentScanner','policyExtraction','claimExport','portalDelivery','automationSchedule','backup',
  'idempotencyRetention','rateLimitRetention','policyJobRetention','oidcLoginTransactionRetention','claimExportRetention',
  'contactChallengeExpiry','backupRestoreSessionReconciliation','providerSync','documentBlobRetention'];

export function signedContext({status='active',agency=agencyId,databaseResourceId='db:agency-a',storageResourceId='objects:agency-a',ttlMs=900,heartbeatMs=200}={}){
  const keys=generateKeyPairSync('ed25519');
  const workerRuntimeIds=Object.fromEntries(workerFields.map(field=>[field,randomUUID()]));
  const raw={schemaVersion:7,deploymentId:randomUUID(),agencyId:agency,generation:3,status,runtimeId:randomUUID(),
    publicOrigin:'https://retention.example.invalid',releaseId:'ocs-retention-test-v1',
    resourceBindings:{database:databaseResourceId,objectStorage:storageResourceId,encryptionKeys:'keys:agency-a',workerQueue:'queue:agency-a',backups:'backup:agency-a'},
    workerRuntimeIds,
    workerLeasePolicies:Object.fromEntries(workerFields.map(field=>[field,{ttlMs,heartbeatMs}])),
    apiRuntimeLeasePolicy:{ttlMs:30_000,heartbeatMs:5_000},
    scannerSignatureProvenance:{publicKeys:[{keyId:'synthetic-scanner',publicKeyPem:keys.publicKey.export({type:'spki',format:'pem'})}]}};
  const payload=Buffer.from(JSON.stringify(raw));
  const verified=verifyTenantDeploymentManifestEnvelope({payload,signature:sign(null,payload,keys.privateKey),keyId:'retention-test-key',trustedPublicKeys:new Map([['retention-test-key',keys.publicKey]])});
  const runtimeId=workerRuntimeIds.documentBlobRetention;
  const tenantDeployment=assertVerifiedTenantWorkerMatches({verified,agencyId:agency,publicOrigin:raw.publicOrigin,workerKind:'document-blob-retention',workerRuntimeId:runtimeId,releaseId:raw.releaseId});
  return{context:{runtime:'production',workerKind:'document-blob-retention',agencyId:agency,workerRuntimeId:runtimeId,releaseId:raw.releaseId,tenantDeployment},manifest:raw};
}

export function storageAdapter(resourceId='objects:agency-a'){
  return Object.freeze({kind:'synthetic-abortable-storage',resourceId,supportsAbortSignal:true,
    retentionCapabilities:Object.freeze({scope:'tenant-private',versionedConditionalDelete:true,durableRemovalReceipts:true,abortSignal:true}),
    async inspect(){return null;},async removeIfUnchanged(){return{status:'changed'};},async getRemovalReceipt(){return null;}});
}

export function databaseFixture({matches=true,inventory=null,inventoryGate=null,evidence=null,evidenceGate=null,job=null}={}){
  const calls=[];
  const client={async query(sql,values){calls.push({sql,values});
    if(sql.includes('app_document_blob_retention_worker_runtime_database_matches'))return{rows:[{matches}]};
    if(sql.includes('app_read_document_family_proposal')||sql.includes('app_record_document_family_proposal')){if(evidenceGate)await evidenceGate();return{rows:[{evidence}]};}
    if(sql.includes('app_read_document_family_job'))return{rows:[{value:job}]};
    if(sql.includes('app_read_document_family_retention_inventory')){if(inventoryGate)await inventoryGate();return{rows:[{inventory}]};}
    return{rows:[]};},release(){calls.push({sql:'RELEASE'});}};
  return{calls,database:{async connect(){calls.push({sql:'CONNECT'});return client;}}};
}

