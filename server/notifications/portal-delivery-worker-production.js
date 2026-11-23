import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { installProductionWorkerShutdownHandlers, runRegisteredProductionWorker } from '../production-worker-runtime.js';
import { productionPortalDeliveryWorkerRegistry } from './portal-delivery-worker-production-registry.js';
import { formatProductionWorkerObservation } from '../production-worker-observation.js';

const safeStatuses=new Set(['idle','interrupted','delivered','retry','failed','review_required','stopped']);

export function formatProductionPortalDeliveryStatus(result){
  const status=safeStatuses.has(result?.status)?result.status:'unknown';
  return `portal delivery worker: ${status}`;
}

export const runProductionPortalDeliveryWorker=({env=process.env,registry=productionPortalDeliveryWorkerRegistry,signal,onResult=()=>{},tenantDeploymentProvider,runtimeLeaseProvider,trustedTenantManifestPublicKeys}={})=>
  runRegisteredProductionWorker({workerKind:'portal-delivery',env,registry,signal,onResult,tenantDeploymentProvider,runtimeLeaseProvider,trustedTenantManifestPublicKeys});

if(process.argv[1]&&import.meta.url===pathToFileURL(path.resolve(process.argv[1])).href){
  const shutdown=installProductionWorkerShutdownHandlers();
  try{
    const result=await runProductionPortalDeliveryWorker({
      signal:shutdown.controller.signal,
      onResult:value=>process.stdout.write(`${formatProductionWorkerObservation('portal-delivery',value)}\n`),
    });
    process.stdout.write(`${formatProductionWorkerObservation('portal-delivery',result)}\n`);
  }catch{
    process.stderr.write('Portal delivery worker did not start or stopped with an operational error; details are withheld.\n');
    process.exitCode=1;
  }finally{shutdown.remove()}
}
