import { createDocumentScannerWorkerRegistry } from './scanner-worker-runtime-config.js';

// Keep production disabled until a reviewed identity, private storage adapter,
// official signature source, lease lifecycle, and shutdown policy are composed.
export const productionDocumentScannerWorkerRegistry = createDocumentScannerWorkerRegistry({});
