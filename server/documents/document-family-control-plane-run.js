/** Explicit private wiring only. Does not discover credentials, register a process, or approve resources. */
import {assertTenantDeploymentControlPlaneRepository} from '../control-plane/tenant-deployment-repository.js';
import {createTenantRuntimeLeaseProvider} from '../control-plane/runtime-lease-provider.js';
import {assertVerifiedTenantWorkerMatches,getTenantWorkerLeasePolicy} from '../tenant-deployment-manifest.js';
import {createDocumentFamilyCheckpoint} from './document-family-checkpoint.js';
import {prepareProductionDocumentFamilyJobWorker} from './document-family-job-production-candidate.js';
import {runPrivateDocumentFamilyJobWorker} from './document-family-job-supervised-run.js';
const fail=code=>Object.assign(Error('Private family control-plane composition is unavailable.'),{code:'DOCUMENT_FAMILY_CONTROL_PLANE_'+code});
export async function runPrivateDocumentFamilyControlPlaneWorker({context,controlPlaneRepository,tenantPool,databaseResourceId,storageAdapter,time,closeTenantResources,mode,signal,operationTimeoutMs,batchTimeoutMs,drainTimeoutMs,pageSize,checkpointTimeoutMs,startupTimeoutMs,shutdownTimeoutMs,limit,maxObjects,batchIntervalMs,maxBatches,onResult,onEvent}={}){
 if(typeof closeTenantResources!=='function')throw fail('INVALID');let checkpoint,preparing=false,ownerClosed=false,closing;
 const closeOwner=async()=>{if(ownerClosed)return;closing??=Promise.resolve().then(closeTenantResources).then(()=>{ownerClosed=true;});try{await closing;}finally{if(!ownerClosed)closing=undefined;}};
 try{
  assertTenantDeploymentControlPlaneRepository(controlPlaneRepository);
  if(context?.runtime!=='production'||context.workerKind!=='document-blob-retention')throw fail('INVALID');const verified=context.tenantDeployment;
  const bound=assertVerifiedTenantWorkerMatches({verified,agencyId:context.agencyId,publicOrigin:verified?.manifest?.publicOrigin,workerKind:context.workerKind,workerRuntimeId:context.workerRuntimeId,releaseId:context.releaseId});const pinnedContext=Object.freeze({...context,tenantDeployment:bound});if(verified.manifest.schemaVersion!==7||databaseResourceId!==verified.manifest.resourceBindings.database)throw fail('INVALID');
  const policy=getTenantWorkerLeasePolicy({manifest:verified,workerKind:context.workerKind}),leaseProvider=createTenantRuntimeLeaseProvider({repository:controlPlaneRepository,maxLeaseDurationMs:policy.ttlMs}),assertCurrent=(lease,options)=>leaseProvider.assertCurrent(lease,options);
  checkpoint=createDocumentFamilyCheckpoint({pool:tenantPool,context:pinnedContext,databaseResourceId,mode,assertRuntimeLeaseCurrent:assertCurrent,current:()=>!ownerClosed,totalTimeoutMs:checkpointTimeoutMs,closeTimeoutMs:drainTimeoutMs});
  return await runPrivateDocumentFamilyJobWorker({context:pinnedContext,leaseProvider,checkpoint,mode,signal,limit,maxObjects,batchIntervalMs,maxBatches,startupTimeoutMs,checkpointTimeoutMs,shutdownTimeoutMs,onResult,onEvent,
   prepareCandidate:pin=>{preparing=true;return prepareProductionDocumentFamilyJobWorker({context:pin.context,database:tenantPool,databaseResourceId,storageAdapter,time,assertRuntimeLeaseCurrent:pin.assertRuntimeLeaseCurrent,withObjectLease:pin.withObjectLease,operationTimeoutMs,batchTimeoutMs,drainTimeoutMs,pageSize,close:closeOwner});},
  });
 }catch{throw fail('UNAVAILABLE');}
 finally{if(!preparing){try{await checkpoint?.close();await closeOwner();}catch{throw fail('CLOSE_UNCONFIRMED');}}}
}
