import { parseProductionRuntimeConfig } from './production-runtime-config.js';
import {
  assertProductionCompositionRegistered,
  parseProductionCompositionSelection,
} from './production-runtime-registry.js';
import { productionRuntimeRegistry } from './production-runtime-static-registry.js';

function fail(message) {
  process.stderr.write(`${message}\n`);
  process.exitCode = 1;
}

let config;
try {
  config = parseProductionRuntimeConfig(process.env);
} catch {
  fail('Production runtime composition preflight failed: configuration is missing or invalid. Run check:production-config; values are not printed.');
}

if (config) {
  let selection;
  try {
    selection = parseProductionCompositionSelection(process.env);
  } catch {
    fail('Production runtime composition preflight failed: selector missing or invalid (`OCS_RUNTIME_COMPOSITION_ID`). Its value is not printed.');
  }
  if (selection) {
    try {
      assertProductionCompositionRegistered({ selection, registry: productionRuntimeRegistry });
      process.stdout.write('Production runtime configuration and static composition passed. No selector value was printed; no factory or provider, database, or secret service was contacted.\n');
    } catch {
      fail('Production runtime composition preflight failed: no reviewed static composition is registered for the selected runtime. Check `OCS_RUNTIME_COMPOSITION_ID` and the statically imported registry; selector values are not printed.');
    }
  }
}

