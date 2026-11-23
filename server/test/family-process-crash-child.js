/** Spawned only by the native crash test. Configuration, including synthetic keys, arrives over IPC. */
import pg from 'pg';
import {generateKeyPairSync,createPublicKey,sign} from 'node:crypto';
import {createTenantDeploymentControlPlaneRepository} from '../control-plane/tenant-deployment-repository.js';
import {verifyTenantDeploymentManifestEnvelope} from '../tenant-deployment-manifest.js';
import {runPrivateDocumentFamilyControlPlaneWorker as run} from '../documents/document-family-control-plane-run.js';
import {createDocumentFamilyInventorySnapshot as snap} from '../documents/document-family-retention-inventory.js';
import {durableFamilyStorage} from './family-durable-storage-fixture.js';
const send=value=>process.send?.(value),hold=()=>new Promise(()=>{});
process.once('message',async input=>{let cpPool,tenantPool;try{
 const c=input.controlPlane,trustedPublicKeys=new Map([[c.keyId,createPublicKey(c.publicKeyPem)]]),envelope={payload:Buffer.from(c.envelope.payload,'base64'),signature:Buffer.from(c.envelope.signature,'base64'),keyId:c.envelope.keyId};
 const verified=verifyTenantDeploymentManifestEnvelope({...envelope,trustedPublicKeys}),manifest=verified.manifest;
 const context={runtime:'production',workerKind:'document-blob-retention',agencyId:manifest.agencyId,workerRuntimeId:manifest.workerRuntimeIds.documentBlobRetention,releaseId:manifest.releaseId,tenantDeployment:verified};
 cpPool=new pg.Pool({connectionString:c.databaseUrl,max:3});tenantPool=new pg.Pool({connectionString:process.env.OCS_DOCUMENT_BLOB_RETENTION_WORKER_TEST_DATABASE_URL,max:2});
 const repository=createTenantDeploymentControlPlaneRepository({pool:cpPool,activeSigningKeyId:c.keyId,trustedPublicKeys,signManifestBytes:async payload=>({keyId:c.keyId,signature:sign(null,payload,c.privateKeyPem)}),trustedResourceAttestationKeys:new Map([[manifest.agencyId,new Map([[c.attestationId,createPublicKey(c.attestationPublicKeyPem)]])]]),resourceAttestationPolicy:{maxAgeMs:60000,now:Date.now},runtimeLeasePolicy:{maxLeaseDurationMs:30000,now:Date.now}});
 let cutPromise;function stopAtCut(checkpointOwner){if(!cutPromise){cutPromise=hold();send({type:'cut',point:input.cut,...(typeof checkpointOwner==='boolean'?{checkpointOwner}:{})});}return cutPromise;}
 const database={async connect(){const db=await tenantPool.connect();let checkpointOwner=false;return{async query(sql,args){const value=await db.query(sql,args);if(sql.includes('app_save_document_family_checkpoint')){checkpointOwner=true;if(input.forceCompetingCommit){const other=await database.connect();try{await other.query('BEGIN');await other.query('COMMIT');}finally{other.release();}}}const checkpointCommit=sql==='COMMIT'&&checkpointOwner;if(sql==='COMMIT'||sql==='ROLLBACK')checkpointOwner=false;if(checkpointCommit&&input.cut==='checkpoint_commit')await stopAtCut(true);return value;},release:destroy=>db.release(destroy)};}};
 const storageAdapter=durableFamilyStorage(input.storageRoot,manifest.resourceBindings.objectStorage,{afterReceipt:input.cut==='provider_receipt'?()=>stopAtCut():async()=>{}});
 const keys=generateKeyPairSync('ed25519'),time={authorityId:'synthetic-t2244',resourceId:'clock:synthetic-t2244',trustedPublicKeys:new Map([['crash-test',keys.publicKey]]),maxRoundTripMs:1000,maxSampleAgeMs:30000,maxUncertaintyMicros:0,async readSignedTime(challenge){const payload=Buffer.from(JSON.stringify(snap({...challenge,kind:'ocs-document-family-retention-clock-response-v1',observedAt:'2030-01-01T00:00:00.000000Z',uncertaintyMicros:0}).inventory));return{keyId:'crash-test',payload,signature:sign(null,payload,keys.privateKey)};}};
 const stop=new AbortController();
 const out=await run({context,controlPlaneRepository:repository,tenantPool:database,databaseResourceId:manifest.resourceBindings.database,storageAdapter,time,closeTenantResources:async()=>{send({type:'close'});await tenantPool.end();},mode:'execute',signal:stop.signal,operationTimeoutMs:10000,batchTimeoutMs:12000,drainTimeoutMs:1000,pageSize:1,checkpointTimeoutMs:2000,startupTimeoutMs:2000,shutdownTimeoutMs:2000,limit:1,maxObjects:1,batchIntervalMs:100,maxBatches:30,onResult:batch=>{if(batch.items.some(x=>x.status==='known_receipts_complete'))stop.abort();}});
 await cpPool.end();cpPool=null;send({type:'result',leaseReleased:out.leaseReleased});process.disconnect();
 }catch{send({type:'failure'});await Promise.allSettled([tenantPool?.end(),cpPool?.end()]);process.exitCode=1;process.disconnect?.();}
});
