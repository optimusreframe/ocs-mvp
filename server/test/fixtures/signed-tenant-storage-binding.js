import { generateKeyPairSync, randomUUID, sign } from 'node:crypto';
import { assertVerifiedTenantDeploymentMatches, deriveTenantObjectStorageBinding, verifyTenantDeploymentManifestEnvelope } from '../../tenant-deployment-manifest.js';

const workerFields=['documentScanner','policyExtraction','claimExport','portalDelivery','automationSchedule','backup','idempotencyRetention','rateLimitRetention','policyJobRetention','oidcLoginTransactionRetention','claimExportRetention','contactChallengeExpiry'];

/** Build an in-memory signed tenant manifest fixture; no key material leaves this test helper. */
export function createSignedTenantStorageBinding({agencyId='11111111-1111-4111-8111-111111111111',resourceId=`objects:${randomUUID()}`,generation=1}={}){
  const keys=generateKeyPairSync('ed25519');
  const manifest={schemaVersion:1,deploymentId:randomUUID(),agencyId,generation,status:'active',runtimeId:randomUUID(),publicOrigin:'https://tenant.example.invalid',releaseId:'ocs-synthetic-storage-binding-v1',
    resourceBindings:{database:`db:${randomUUID()}`,objectStorage:resourceId,encryptionKeys:`keys:${randomUUID()}`,workerQueue:`queue:${randomUUID()}`,backups:`backup:${randomUUID()}`},
    workerRuntimeIds:Object.fromEntries(workerFields.map(field=>[field,randomUUID()]))};
  const payload=Buffer.from(JSON.stringify(manifest));
  const verified=verifyTenantDeploymentManifestEnvelope({payload,signature:sign(null,payload,keys.privateKey),keyId:'synthetic-binding-v1',trustedPublicKeys:new Map([['synthetic-binding-v1',keys.publicKey]])});
  const runtimeBound=assertVerifiedTenantDeploymentMatches({verified,agencyId,publicOrigin:manifest.publicOrigin,runtimeId:manifest.runtimeId,deploymentGeneration:generation,releaseId:manifest.releaseId});
  return deriveTenantObjectStorageBinding({verified:runtimeBound,agencyId});
}
