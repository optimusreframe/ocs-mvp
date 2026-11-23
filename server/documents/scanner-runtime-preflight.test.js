import assert from 'node:assert/strict';
import { chmod, mkdtemp, readFile, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { formatScannerPreflightSummary, runScannerRuntimePreflight, verifyLocalIdentity } from './scanner-runtime-preflight.js';

const agencyId = '11111111-1111-4111-8111-111111111111';

test('package scanner preflight command selects the local runtime so it reports local blockers', async () => {
  const packageJson = JSON.parse(await readFile(new URL('../../package.json', import.meta.url), 'utf8'));
  assert.match(packageJson.scripts['check:scanner-runtime'], /^OCS_RUNTIME=local-development node server\/documents\/scanner-runtime-preflight\.js$/);
});

test('local scanner identity probe bounds connection and queries and always closes its client', async () => {
  let options;
  let ended = false;
  const statements = [];
  const result = await verifyLocalIdentity({
    databaseUrl: 'postgres://ocs_scanner:synthetic@127.0.0.1:55432/ocs_local',
    agencyId,
    clientFactory: (value) => {
      options = value;
      return {
        async connect() {},
        async query(statement, values) {
          statements.push({ statement, values });
          return statement.startsWith('SELECT app_verify_document_scan_worker_identity')
            ? { rows: [{ active: true }] }
            : { rows: [] };
        },
        async end() { ended = true; },
      };
    },
  });

  assert.equal(result.status, 'verified');
  assert.equal(options.connectionTimeoutMillis, 5_000);
  assert.equal(options.query_timeout, 5_000);
  assert.equal(options.statement_timeout, 5_000);
  assert.equal(statements[0].statement, 'BEGIN READ ONLY');
  assert.equal(statements.at(-1).statement, 'COMMIT');
  assert.equal(ended, true);
});

test('local scanner identity probe contains timed out query failures and closes its client', async () => {
  let ended = false;
  const result = await verifyLocalIdentity({
    databaseUrl: 'postgres://ocs_scanner:synthetic@127.0.0.1:55432/ocs_local',
    agencyId,
    clientFactory: () => ({
      async connect() {},
      async query(statement) {
        if (statement.startsWith('SELECT app_verify_document_scan_worker_identity')) throw new Error('private query detail');
        return { rows: [] };
      },
      async end() { ended = true; },
    }),
  });

  assert.deepEqual(result, { status: 'unavailable' });
  assert.equal(ended, true);
});

async function createPrivateRoot() {
  const root = await mkdtemp(path.join(os.tmpdir(), 'ocs-scanner-preflight-'));
  await chmod(root, 0o700);
  return root;
}

test('scanner preflight reports only local checks and never resolves tenant identity by claiming work', async () => {
  const root = await createPrivateRoot();
  let signatureCalls = 0;
  let databaseCalls = 0;
  let identityCalls = 0;
  try {
    const result = await runScannerRuntimePreflight({
      cwd: process.cwd(),
      env: {
        OCS_RUNTIME: 'local-development', OCS_SCANNER_AGENCY_ID: agencyId,
        OCS_LOCAL_DOCUMENT_ROOT: root, CLAMAV_DATABASE_PATH: '/private/signatures',
        CLAMAV_MAX_DATABASE_AGE_HOURS: '24',
      },
      signatureVerifier: async () => { signatureCalls += 1; return { status: 'verified' }; },
      databaseUrlFactory: () => { databaseCalls += 1; return 'postgres://ocs_scanner:synthetic@127.0.0.1:55432/ocs_local'; },
      databaseTargetValidator: () => ({ href: 'postgres://127.0.0.1/ocs_local' }),
      identityVerifier: async ({ agencyId: checkedAgency }) => {
        identityCalls += 1;
        assert.equal(checkedAgency, agencyId);
        return { status: 'verified' };
      },
    });
    assert.equal(result.status, 'ready');
    assert.deepEqual(result.checks.map(({ name, status }) => [name, status]), [
      ['runtime', 'ready'], ['tenant_id_format', 'ready'], ['private_storage_root', 'ready'],
      ['signature_database', 'ready'], ['database_target', 'ready'], ['tenant_identity', 'ready'],
    ]);
    assert.equal(result.identityBinding, 'verified');
    assert.equal(signatureCalls, 1);
    assert.equal(databaseCalls, 1);
    assert.equal(identityCalls, 1);
    assert.match(formatScannerPreflightSummary(result), /database access=loopback read-only; provider connection=none/);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test('non-local runtime blocks preflight before signature or database inspection', async () => {
  let signatureCalls = 0;
  let databaseCalls = 0;
  let identityCalls = 0;
  const result = await runScannerRuntimePreflight({
    env: { OCS_RUNTIME: 'production' },
    signatureVerifier: async () => { signatureCalls += 1; throw new Error('must not run'); },
    databaseUrlFactory: () => { databaseCalls += 1; throw new Error('must not run'); },
    identityVerifier: async () => { identityCalls += 1; throw new Error('must not run'); },
  });
  assert.equal(result.status, 'blocked');
  assert.deepEqual(result.checks, [{ name: 'runtime', status: 'blocked', reason: 'runtime_not_local' }]);
  assert.equal(signatureCalls, 0);
  assert.equal(databaseCalls, 0);
  assert.equal(identityCalls, 0);
  assert.doesNotMatch(formatScannerPreflightSummary(result), /production|must not run/);
});

test('preflight blocks a workspace storage root, stale signatures, and unsafe database target with safe codes', async () => {
  const result = await runScannerRuntimePreflight({
    cwd: process.cwd(),
    env: {
      OCS_RUNTIME: 'local-development', OCS_SCANNER_AGENCY_ID: agencyId,
      OCS_LOCAL_DOCUMENT_ROOT: path.join(process.cwd(), 'private-documents'),
    },
    signatureVerifier: async () => ({ status: 'unavailable', reason: 'signature_database_stale' }),
    databaseUrlFactory: () => 'postgres://ocs_scanner:top-secret@remote.example.invalid/ocs_local',
    databaseTargetValidator: () => { throw new Error('url must never be printed'); },
    identityVerifier: async () => { throw new Error('identity query must not run'); },
  });
  assert.equal(result.status, 'blocked');
  assert.deepEqual(result.checks.filter(({ status }) => status === 'blocked').map(({ name, reason }) => [name, reason]), [
    ['private_storage_root', 'private_storage_root_untrusted'],
    ['signature_database', 'signature_database_stale'],
    ['database_target', 'database_target_invalid'],
  ]);
  const summary = formatScannerPreflightSummary(result);
  assert.doesNotMatch(summary, /remote\.example|top-secret|url must/);
});

test('preflight preserves the explicit unverified FreshClam provenance blocker', async () => {
  const result = await runScannerRuntimePreflight({
    cwd: process.cwd(),
    env: {
      OCS_RUNTIME: 'local-development', OCS_SCANNER_AGENCY_ID: agencyId,
      OCS_LOCAL_DOCUMENT_ROOT: path.join(process.cwd(), 'private-documents'),
    },
    signatureVerifier: async () => ({ status: 'unavailable', reason: 'signature_database_provenance_unverified' }),
    databaseUrlFactory: () => 'postgres://ocs_scanner:synthetic@127.0.0.1:55432/ocs_local',
    databaseTargetValidator: () => {},
    identityVerifier: async () => ({ status: 'verified' }),
  });
  assert.equal(result.status, 'blocked');
  assert.deepEqual(result.checks.find(({ name }) => name === 'signature_database'), {
    name: 'signature_database', status: 'blocked', reason: 'signature_database_provenance_unverified',
  });
});

test('inactive or unavailable tenant identity blocks scanner readiness without leaking query errors', async () => {
  const root = await createPrivateRoot();
  try {
    const result = await runScannerRuntimePreflight({
      cwd: process.cwd(),
      env: {
        OCS_RUNTIME: 'local-development', OCS_SCANNER_AGENCY_ID: agencyId,
        OCS_LOCAL_DOCUMENT_ROOT: root,
      },
      signatureVerifier: async () => ({ status: 'verified' }),
      databaseUrlFactory: () => 'postgres://ocs_scanner:secret@127.0.0.1:55432/ocs_local',
      databaseTargetValidator: () => ({}),
      identityVerifier: async () => { throw new Error('private database diagnostic'); },
    });
    assert.equal(result.status, 'blocked');
    assert.equal(result.identityBinding, 'unavailable');
    assert.deepEqual(result.checks.at(-1), {
      name: 'tenant_identity', status: 'blocked', reason: 'scanner_identity_check_failed',
    });
    assert.doesNotMatch(formatScannerPreflightSummary(result), /secret|private database diagnostic/);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});
