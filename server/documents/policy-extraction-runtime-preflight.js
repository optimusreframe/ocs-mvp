import { lstat, realpath } from 'node:fs/promises';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { Client } from 'pg';
import { LOCAL_POLICY_WORKER_ACTOR_ID } from '../db/policy-worker-role.js';
import { assertOcsLocalDatabaseUrl, localPolicyWorkerDatabaseUrl } from '../db/local-config.js';
import { createPolicyExtractionProvider } from './policy-extraction-provider.js';

const uuidPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
function check(name, passed, reason = null) {
  return { name, status: passed ? 'ready' : 'blocked', reason: passed ? null : reason };
}

function inside(parent, child) {
  const relative = path.relative(parent, child);
  return relative === '' || (!relative.startsWith(`..${path.sep}`) && relative !== '..' && !path.isAbsolute(relative));
}

async function inspectPrivateRoot(root, cwd) {
  if (typeof root !== 'string' || !path.isAbsolute(root)) return 'private_storage_root_required';
  const resolved = path.resolve(root);
  if (inside(path.resolve(cwd), resolved)) return 'private_storage_root_untrusted';
  try {
    const stat = await lstat(resolved);
    const canonical = await realpath(resolved);
    if (stat.isSymbolicLink() || !stat.isDirectory() || (stat.mode & 0o077) !== 0 || inside(path.resolve(cwd), canonical)) {
      return 'private_storage_root_untrusted';
    }
  } catch {
    return 'private_storage_root_unavailable';
  }
  return null;
}

export async function verifyLocalIdentity({ databaseUrl, agencyId, actorId, clientFactory = (config) => new Client(config) }) {
  const client = clientFactory({ connectionString: databaseUrl, application_name: 'ocs-policy-worker-readiness-check' });
  try {
    await client.connect();
    await client.query('BEGIN READ ONLY');
    await client.query("SELECT set_config('ocs.agency_id',$1,true),set_config('ocs.actor_id',$2,true)", [agencyId, actorId]);
    await client.query('SET LOCAL ROLE ocs_policy_worker');
    const active = (await client.query('SELECT app_verify_policy_extraction_worker_identity($1) AS active', [agencyId])).rows[0]?.active === true;
    await client.query('COMMIT');
    return active ? { status: 'verified' } : { status: 'inactive' };
  } catch {
    await client.query('ROLLBACK').catch(() => {});
    return { status: 'unavailable' };
  } finally {
    await client.end().catch(() => {});
  }
}

/** Read-only local preflight. It never invokes the extraction adapter or mutates queue state. */
export async function runPolicyExtractionRuntimePreflight({
  env = process.env,
  cwd = process.cwd(),
  provider = createPolicyExtractionProvider(),
  databaseUrlFactory = () => localPolicyWorkerDatabaseUrl({ env }),
  databaseTargetValidator = assertOcsLocalDatabaseUrl,
  identityVerifier = verifyLocalIdentity,
} = {}) {
  const checks = [];
  const runtimeReady = env.OCS_RUNTIME === 'local-development';
  checks.push(check('runtime', runtimeReady, 'runtime_not_local'));
  if (!runtimeReady) return { status: 'blocked', checks, identityBinding: 'not_checked' };

  if (!provider || typeof provider.enabled !== 'boolean') {
    checks.push(check('provider', false, 'provider_configuration_invalid'));
    return { status: 'blocked', checks, identityBinding: 'not_checked' };
  }
  if (!provider.enabled) {
    checks.push(check('provider', false, 'provider_disabled'));
    return { status: 'disabled', checks, identityBinding: 'not_checked' };
  }
  checks.push(check('provider', true));

  const tenantReady = uuidPattern.test(env.OCS_POLICY_WORKER_AGENCY_ID ?? '');
  checks.push(check('tenant_id_format', tenantReady, 'synthetic_tenant_id_invalid'));
  const storageFailure = await inspectPrivateRoot(env.OCS_LOCAL_DOCUMENT_ROOT, cwd);
  checks.push(check('private_storage_root', !storageFailure, storageFailure));

  let databaseReady = false;
  let databaseUrl;
  try {
    databaseUrl = databaseUrlFactory();
    databaseTargetValidator(databaseUrl, 'ocs_policy_worker_local');
    databaseReady = true;
  } catch {
    databaseReady = false;
  }
  checks.push(check('database_target', databaseReady, 'database_target_invalid'));

  if (!databaseReady || !tenantReady) return { status: 'blocked', checks, identityBinding: 'not_checked' };
  let identityResult;
  try {
    identityResult = await identityVerifier({ databaseUrl, agencyId: env.OCS_POLICY_WORKER_AGENCY_ID, actorId: LOCAL_POLICY_WORKER_ACTOR_ID });
  } catch {
    identityResult = { status: 'unavailable' };
  }
  const identityReady = identityResult?.status === 'verified';
  const identityReason = identityResult?.status === 'inactive' ? 'worker_identity_inactive' : 'worker_identity_check_failed';
  checks.push(check('tenant_identity', identityReady, identityReason));
  return {
    status: checks.every((item) => item.status === 'ready') ? 'ready' : 'blocked',
    checks,
    identityBinding: identityReady ? 'verified' : identityResult?.status === 'inactive' ? 'inactive' : 'unavailable',
  };
}

export function formatPolicyExtractionPreflightSummary(result) {
  if (result.status === 'disabled') return 'Policy extraction worker preflight: disabled; provider=none; database access=none; external processing=none.\n';
  const failed = result.checks.filter((item) => item.status !== 'ready');
  if (result.status === 'ready') {
    return 'Policy extraction worker preflight: ready; checks=6/6; tenant identity binding=verified; database access=loopback read-only; extraction adapter=not invoked.\n';
  }
  return `Policy extraction worker preflight: blocked; failed_checks=${failed.map((item) => item.name).join(',') || 'unknown'}; identity_binding=${result.identityBinding}; database access=none_or_validated_loopback_read_only; extraction adapter=not invoked.\n`;
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  const result = await runPolicyExtractionRuntimePreflight();
  process.stdout.write(formatPolicyExtractionPreflightSummary(result));
  if (result.status === 'blocked') process.exitCode = 1;
}
