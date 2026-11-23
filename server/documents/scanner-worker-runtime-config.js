import {
  assertProductionWorkerRegistered,
  createProductionWorkerComposition,
  createProductionWorkerRegistry,
  parseProductionWorkerConfig,
  resolveProductionWorkerComposition,
} from '../production-worker-runtime.js';

const workerKind = 'document-scanner';

export const parseDocumentScannerWorkerRuntimeConfig = (env = process.env) => parseProductionWorkerConfig({ env, workerKind });
export const createDocumentScannerWorkerRegistry = (factories = {}) => createProductionWorkerRegistry({ workerKind, factories });
export const assertDocumentScannerWorkerRegistered = ({ config, registry } = {}) => assertProductionWorkerRegistered({ config, registry });
export const createDocumentScannerWorkerComposition = ({ run, close } = {}) => createProductionWorkerComposition({ workerKind, run, close });
export const resolveDocumentScannerWorkerComposition = ({ config, registry, signal, env, tenantDeploymentProvider, runtimeLeaseProvider, trustedTenantManifestPublicKeys } = {}) =>
  resolveProductionWorkerComposition({ config, registry, signal, env, tenantDeploymentProvider, runtimeLeaseProvider, trustedTenantManifestPublicKeys });
