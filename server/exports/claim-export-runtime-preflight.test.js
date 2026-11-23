import assert from 'node:assert/strict';
import { mkdtemp, chmod, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { formatClaimExportPreflightSummary, runClaimExportRuntimePreflight, verifyLocalIdentity } from './claim-export-runtime-preflight.js';

const agencyId = '11111111-1111-4111-8111-111111111111';
const databaseUrl = new URL('postgres://ocs_claim_export_worker_local:synthetic@127.0.0.1:55432/ocs_local');

async function privateRoot(t) {
  const root = await mkdtemp(path.join(os.tmpdir(), 'ocs-export-preflight-'));
  await chmod(root, 0o700);
  t.after(() => rm(root, { recursive: true, force: true }));
  return root;
}

test('export preflight refuses non-local runtime before opening PostgreSQL', async () => {
  let databaseTouched = false;
  const result = await runClaimExportRuntimePreflight({
    env: { OCS_RUNTIME: 'production' },
    databaseUrlFactory: () => { databaseTouched = true; throw new Error('must not connect'); },
  });
  assert.equal(result.status, 'blocked');
  assert.equal(result.checks[0].reason, 'runtime_not_local');
  assert.equal(databaseTouched, false);
  assert.match(formatClaimExportPreflightSummary(result), /claim data=not read/);
});

test('export preflight validates the restricted root, loopback role and active tenant actor mapping read-only', async (t) => {
  const root = await privateRoot(t);
  let verified;
  const result = await runClaimExportRuntimePreflight({
    env: { OCS_RUNTIME: 'local-development', OCS_CLAIM_EXPORT_WORKER_AGENCY_ID: agencyId, OCS_LOCAL_DOCUMENT_ROOT: root },
    cwd: path.join(os.tmpdir(), 'ocs-workspace-fixture'),
    databaseUrlFactory: () => databaseUrl,
    databaseTargetValidator: (url, role) => {
      assert.equal(url.hostname, '127.0.0.1');
      assert.equal(role, 'ocs_claim_export_worker_local');
    },
    identityVerifier: async (args) => { verified = args; return { status: 'verified' }; },
  });
  assert.equal(result.status, 'ready');
  assert.equal(result.checks.length, 5);
  assert.equal(result.identityBinding, 'verified');
  assert.equal(verified.agencyId, agencyId);
  assert.equal(verified.actorId, '00000000-0000-4000-8000-000000000058');
  assert.match(formatClaimExportPreflightSummary(result), /checks=5\/5/);
});

test('export preflight blocks revoked identity and an untrusted database or storage root', async (t) => {
  const root = await privateRoot(t);
  const base = {
    env: { OCS_RUNTIME: 'local-development', OCS_CLAIM_EXPORT_WORKER_AGENCY_ID: agencyId, OCS_LOCAL_DOCUMENT_ROOT: root },
    cwd: path.join(os.tmpdir(), 'ocs-workspace-fixture'),
    databaseUrlFactory: () => databaseUrl,
    databaseTargetValidator: () => {},
    identityVerifier: async () => ({ status: 'inactive' }),
  };
  const revoked = await runClaimExportRuntimePreflight(base);
  assert.equal(revoked.identityBinding, 'inactive');
  assert.ok(revoked.checks.some((item) => item.reason === 'worker_identity_inactive'));
  const untrustedStorage = await runClaimExportRuntimePreflight({ ...base, env: { ...base.env, OCS_LOCAL_DOCUMENT_ROOT: path.join(base.cwd, 'private') } });
  assert.ok(untrustedStorage.checks.some((item) => item.reason === 'private_storage_root_untrusted'));
  const untrustedDatabase = await runClaimExportRuntimePreflight({ ...base, databaseTargetValidator: () => { throw new Error('remote'); } });
  assert.equal(untrustedDatabase.identityBinding, 'not_checked');
  assert.ok(untrustedDatabase.checks.some((item) => item.reason === 'database_target_invalid'));
});

test('export identity preflight is read-only and activates only the export capability role', async () => {
  const statements = [];
  const result = await verifyLocalIdentity({
    databaseUrl,
    agencyId,
    actorId: '00000000-0000-4000-8000-000000000058',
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
    'SET LOCAL ROLE ocs_claim_export_worker',
    'SELECT app_verify_claim_export_worker_identity($1) AS active',
    'COMMIT', 'end',
  ]);
});
