import { parseProductionRuntimeConfig } from './production-runtime-config.js';
import { PRODUCTION_RUNTIME_REQUIRED_ENVIRONMENT_VARIABLES as requiredVariables } from './production-runtime-environment.js';

function missingVariableNames(env) {
  return requiredVariables.filter(name => typeof env[name] !== 'string' || env[name].length === 0);
}

const knownVariableNames=new Set([...requiredVariables,'PORT','HOST']);

try {
  parseProductionRuntimeConfig(process.env);
  process.stdout.write('Production configuration syntax and local invariants passed. No database, identity provider, or storage service was contacted; this check does not start the production runtime.\n');
} catch (error) {
  process.stderr.write('Production configuration preflight failed. Check required OCS_* variables; values and credentials are never printed.\n');
  const missing = missingVariableNames(process.env);
  if (missing.length) process.stderr.write(`Missing variable names: ${missing.join(', ')}\n`);
  const missingSet=new Set(missing);
  const invalidNames=Array.isArray(error?.environmentVariableNames)?[...new Set(error.environmentVariableNames.filter(name=>knownVariableNames.has(name)&&!missingSet.has(name)))]:[];
  if(invalidNames.length)process.stderr.write(`Invalid variable names: ${invalidNames.join(', ')}\n`);
  else if(!missing.length)process.stderr.write('No required variables are empty; one or more configured values failed validation. Values are not printed.\n');
  process.exitCode = 1;
}
