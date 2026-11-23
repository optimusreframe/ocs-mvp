import { lstat, realpath } from 'node:fs/promises';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { Client } from 'pg';
import { assertOcsLocalDatabaseUrl, localScannerDatabaseUrl } from '../db/local-config.js';
import { verifyClamAvSignatureDatabase } from './signature-database.js';

const uuidPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const failureReasons = new Set([
  'runtime_not_local', 'synthetic_tenant_id_invalid', 'private_storage_root_required',
  'private_storage_root_unavailable', 'private_storage_root_untrusted',
  'signature_database_path_required', 'signature_freshness_policy_missing',
  'signature_database_configuration_invalid', 'signature_database_unavailable',
  'signature_database_directory_untrusted', 'signature_database_entry_invalid',
  'signature_database_sidecar_untrusted', 'untrusted_signature_database_entry',
  'signature_database_archive_untrusted', 'required_signature_archives_missing',
  'duplicate_signature_archive', 'signature_database_sidecar_unpaired',
  'signature_archive_verification_failed', 'signature_database_time_invalid',
  'signature_database_provenance_unverified',
  'signature_database_stale', 'database_target_invalid', 'signature_database_check_failed',
  'scanner_identity_inactive', 'scanner_identity_check_failed',
]);
const scannerActorId = '00000000-0000-4000-8000-000000000018';
const identityCheckTimeoutMs = 5_000;

function isInside(parent, child) {
  const relative = path.relative(parent, child);
  return relative === '' || (!relative.startsWith(`..${path.sep}`) && relative !== '..' && !path.isAbsolute(relative));
}

function check(name, passed, reason = null) {
  return { name, status: passed ? 'ready' : 'blocked', reason: passed ? null : reason };
}

export async function verifyLocalIdentity({ databaseUrl, agencyId, clientFactory = (options) => new Client(options) }) {
  const client = clientFactory({
    connectionString: databaseUrl,
    application_name: 'ocs-scanner-readiness-check',
    connectionTimeoutMillis: identityCheckTimeoutMs,
    query_timeout: identityCheckTimeoutMs,
    statement_timeout: identityCheckTimeoutMs,
  });
  try {
    await client.connect();
    await client.query('BEGIN READ ONLY');
    await client.query("SELECT set_config('ocs.agency_id',$1,true),set_config('ocs.actor_id',$2,true)", [agencyId, scannerActorId]);
    const active = (await client.query('SELECT app_verify_document_scan_worker_identity($1) AS active', [agencyId])).rows[0]?.active === true;
    await client.query('COMMIT');
    return active ? { status: 'verified' } : { status: 'inactive' };
  } catch {
    await client.query('ROLLBACK').catch(() => {});
    return { status: 'unavailable' };
  } finally {
    await client.end().catch(() => {});
  }
}

async function inspectPrivateRoot(root, cwd) {
  if (typeof root !== 'string' || !path.isAbsolute(root)) return 'private_storage_root_required';
  const resolved = path.resolve(root);
  if (isInside(path.resolve(cwd), resolved)) return 'private_storage_root_untrusted';
  try {
    const stat = await lstat(resolved);
    const canonical = await realpath(resolved);
    if (stat.isSymbolicLink() || !stat.isDirectory() || (stat.mode & 0o077) !== 0
      || isInside(path.resolve(cwd), canonical)) return 'private_storage_root_untrusted';
  } catch {
    return 'private_storage_root_unavailable';
  }
  return null;
}

/**
 * Read-only local scanner preflight. It may connect only to the validated
 * loopback OCS database to verify identity; it never contacts providers or
 * writes database rows/files.
 */
export async function runScannerRuntimePreflight({
  env = process.env,
  cwd = process.cwd(),
  signatureVerifier = verifyClamAvSignatureDatabase,
  databaseUrlFactory = localScannerDatabaseUrl,
  databaseTargetValidator = assertOcsLocalDatabaseUrl,
  identityVerifier = verifyLocalIdentity,
} = {}) {
  const checks = [];
  const runtimeReady = env.OCS_RUNTIME === 'local-development';
  checks.push(check('runtime', runtimeReady, 'runtime_not_local'));
  if (!runtimeReady) return { status: 'blocked', checks, identityBinding: 'not_checked' };

  const tenantReady = uuidPattern.test(env.OCS_SCANNER_AGENCY_ID ?? '');
  checks.push(check('tenant_id_format', tenantReady, 'synthetic_tenant_id_invalid'));
  const storageFailure = await inspectPrivateRoot(env.OCS_LOCAL_DOCUMENT_ROOT, cwd);
  checks.push(check('private_storage_root', !storageFailure, storageFailure));

  let signatureResult;
  try {
    signatureResult = await signatureVerifier({
      databasePath: env.CLAMAV_DATABASE_PATH,
      maxAgeHours: env.CLAMAV_MAX_DATABASE_AGE_HOURS,
    });
  } catch {
    signatureResult = { status: 'unavailable', reason: 'signature_database_check_failed' };
  }
  const signatureReady = signatureResult?.status === 'verified';
  const signatureReason = failureReasons.has(signatureResult?.reason) ? signatureResult.reason : 'signature_database_check_failed';
  checks.push(check('signature_database', signatureReady, signatureReason));

  let databaseReady = false;
  let databaseUrl;
  try {
    databaseUrl = databaseUrlFactory();
    databaseTargetValidator(databaseUrl, 'ocs_scanner');
    databaseReady = true;
  } catch {
    databaseReady = false;
  }
  checks.push(check('database_target', databaseReady, 'database_target_invalid'));

  if (!databaseReady || !tenantReady) {
    return { status: 'blocked', checks, identityBinding: 'not_checked' };
  }
  let identityResult;
  try {
    identityResult = await identityVerifier({ databaseUrl, agencyId: env.OCS_SCANNER_AGENCY_ID });
  } catch {
    identityResult = { status: 'unavailable' };
  }
  const identityReady = identityResult?.status === 'verified';
  const identityReason = identityResult?.status === 'inactive' ? 'scanner_identity_inactive' : 'scanner_identity_check_failed';
  checks.push(check('tenant_identity', identityReady, identityReason));

  return {
    status: checks.every((item) => item.status === 'ready') ? 'ready' : 'blocked',
    checks,
    identityBinding: identityReady ? 'verified' : identityResult?.status === 'inactive' ? 'inactive' : 'unavailable',
  };
}

export function formatScannerPreflightSummary(result) {
  const failed = result.checks.filter((item) => item.status !== 'ready');
  if (result.status === 'ready') {
    return 'Scanner local preflight: ready; checks=6/6; tenant identity binding=verified; database access=loopback read-only; provider connection=none.\n';
  }
  return `Scanner local preflight: blocked; failed_checks=${failed.map((item) => item.name).join(',') || 'unknown'}; identity_binding=${result.identityBinding}; database_access=none_or_validated_loopback_read_only; provider connection=none.\n`;
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  const result = await runScannerRuntimePreflight();
  process.stdout.write(formatScannerPreflightSummary(result));
  if (result.status !== 'ready') process.exitCode = 1;
}
