import { createProductionBundle } from './package-production-bundle.mjs';
import { verifyProductionBundleRuntime } from './verify-production-bundle-runtime.mjs';

const bundle = await createProductionBundle();
const verification = await verifyProductionBundleRuntime(bundle.directory);
process.stdout.write(`Local release ${verification.bundleId}: ${verification.installedProductionDependencies ? 'dependencies installed offline' : 'dependency installation failed'}; ${verification.productionEntrypointRejectedEmptyComposition ? 'production composition correctly refused' : 'composition refusal failed'}; ${verification.workerCandidates.workerKinds} worker kinds imported and refused unregistered startup.\n`);
process.stdout.write(`Worker candidate verification: ${JSON.stringify(verification.workerCandidates)}\n`);
