import { createProductionRuntimeRegistry } from './production-runtime-registry.js';

// Keep empty until identity, database, secret custody, portal identity, and
// private storage providers have been selected and reviewed as one composition.
// Production factories belong here as static imports; never resolve env paths.
export const productionRuntimeRegistry = createProductionRuntimeRegistry({});

