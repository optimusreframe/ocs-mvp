import assert from 'node:assert/strict';
import { mkdtemp, chmod, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { createPolicyExtractionProvider } from './policy-extraction-provider.js';
import { formatPolicyExtractionPreflightSummary, runPolicyExtractionRuntimePreflight, verifyLocalIdentity } from './policy-extraction-runtime-preflight.js';

const agencyId = '11111111-1111-4111-8111-111111111111';
const databaseUrl = new URL('postgres://ocs_policy_worker_local:synthetic@127.0.0.1:55432/ocs_local');
const provider = createPolicyExtractionProvider({ provider: 'openai', model: 'synthetic-model', version: 'synthetic-v1', extract: async () => ({ candidates: {} }) });

async function privateRoot(t) {
  const root = await mkdtemp(path.join(os.tmpdir(), 'ocs-policy-worker-preflight-'));
  await chmod(root, 0o700);
  t.after(() => rm(root, { recursive: true, force: true }));
  return root;
}

test('policy worker preflight stays disabled without opening database or provider', async () => {
  let databaseTouched = false;
  const result = await runPolicyExtractionRuntimePreflight({
    env: { OCS_RUNTIME: 'local-development' },
    databaseUrlFactory: () => { databaseTouched = true; throw new Error('must not connect'); },
  });
  assert.equal(result.status, 'disabled');
  assert.equal(databaseTouched, false);
  assert.match(formatPolicyExtractionPreflightSummary(result), /database access=none/);
});

test('policy worker preflight rejects non-local runtime before reading configuration', async () => {
  let databaseTouched = false;
  const result = await runPolicyExtractionRuntimePreflight({
    env: { OCS_RUNTIME: 'production', OCS_POLICY_WORKER_AGENCY_ID: agencyId },
    provider,
    databaseUrlFactory: () => { databaseTouched = true; throw new Error('must not connect'); },
  });
  assert.equal(result.status, 'blocked');
  assert.equal(result.checks[0].reason, 'runtime_not_local');
  assert.equal(databaseTouched, false);
});

test('policy worker preflight verifies the private root and active tenant identity read-only', async (t) => {
  const root = await privateRoot(t);
  let identityArgs;
  const result = await runPolicyExtractionRuntimePreflight({
    env: { OCS_RUNTIME: 'local-development', OCS_POLICY_WORKER_AGENCY_ID: agencyId, OCS_LOCAL_DOCUMENT_ROOT: root },
    cwd: path.join(os.tmpdir(), 'ocs-workspace-fixture'),
    provider,
    databaseUrlFactory: () => databaseUrl,
    databaseTargetValidator: (url, role) => {
      assert.equal(url.hostname, '127.0.0.1');
      assert.equal(role, 'ocs_policy_worker_local');
    },
    identityVerifier: async (args) => { identityArgs = args; return { status: 'verified' }; },
  });
  assert.equal(result.status, 'ready');
  assert.equal(result.identityBinding, 'verified');
  assert.equal(result.checks.length, 6);
  assert.equal(identityArgs.agencyId, agencyId);
  assert.equal(identityArgs.actorId, '00000000-0000-4000-8000-000000000020');
  assert.match(formatPolicyExtractionPreflightSummary(result), /extraction adapter=not invoked/);
});

test('policy worker preflight blocks untrusted storage, non-loopback targets, and revoked identities', async (t) => {
  const root = await privateRoot(t);
  const base = {
    env: { OCS_RUNTIME: 'local-development', OCS_POLICY_WORKER_AGENCY_ID: agencyId, OCS_LOCAL_DOCUMENT_ROOT: root },
    cwd: path.join(os.tmpdir(), 'ocs-workspace-fixture'),
    provider,
    databaseUrlFactory: () => databaseUrl,
    databaseTargetValidator: () => {},
    identityVerifier: async () => ({ status: 'inactive' }),
  };
  const revoked = await runPolicyExtractionRuntimePreflight(base);
  assert.equal(revoked.status, 'blocked');
  assert.equal(revoked.identityBinding, 'inactive');
  assert.ok(revoked.checks.some((item) => item.reason === 'worker_identity_inactive'));

  const untrustedStorage = await runPolicyExtractionRuntimePreflight({ ...base, env: { ...base.env, OCS_LOCAL_DOCUMENT_ROOT: path.join(base.cwd, 'private') } });
  assert.ok(untrustedStorage.checks.some((item) => item.reason === 'private_storage_root_untrusted'));

  const untrustedDatabase = await runPolicyExtractionRuntimePreflight({ ...base, databaseTargetValidator: () => { throw new Error('not loopback'); } });
  assert.equal(untrustedDatabase.identityBinding, 'not_checked');
  assert.ok(untrustedDatabase.checks.some((item) => item.reason === 'database_target_invalid'));
});

test('policy worker identity preflight is read-only and activates only the policy capability role', async () => {
  const statements = [];
  const result = await verifyLocalIdentity({
    databaseUrl,
    agencyId,
    actorId: '00000000-0000-4000-8000-000000000020',
    clientFactory: () => ({
      async connect() { statements.push('connect'); },
      async query(sql) { statements.push(sql); return { rows: [{ active: true }] }; },
      async end() { statements.push('end'); },
    }),
  });
  assert.deepEqual(result, { status: 'verified' });
  assert.deepEqual(statements, [
    'connect', 'BEGIN READ ONLY',
    "SELECT set_config('ocs.agency_id',$1,true),set_config('ocs.actor_id',$2,true)",
    'SET LOCAL ROLE ocs_policy_worker',
    'SELECT app_verify_policy_extraction_worker_identity($1) AS active',
    'COMMIT', 'end',
  ]);
});
