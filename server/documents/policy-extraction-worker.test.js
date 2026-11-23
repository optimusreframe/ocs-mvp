import assert from 'node:assert/strict';
import { mkdtemp, chmod, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { createPolicyExtractionProvider } from './policy-extraction-provider.js';
import { formatLocalPolicyExtractionStatus, runPolicyExtractionWorker } from './policy-extraction-worker.js';

test('local policy worker output formats only known job statuses', () => {
  const output=formatLocalPolicyExtractionStatus({status:'failed\nprivate-client-document.pdf',jobId:'private-job',failureCode:'secret'});
  assert.equal(output,'policy extraction worker: unknown');
  assert.doesNotMatch(output,/private|\.pdf|secret/);
  assert.equal(formatLocalPolicyExtractionStatus({status:'queued'}),'policy extraction worker: queued');
});

test('local worker entrypoint returns before database setup when provider is disabled', async () => {
  const result = await runPolicyExtractionWorker({
    env: { OCS_RUNTIME: 'local-development' },
    provider: createPolicyExtractionProvider(),
    onResult: () => {},
  });
  assert.deepEqual(result, { status: 'disabled', processed: 0 });
});

test('local worker entrypoint refuses any non-local runtime even when extraction is disabled', async () => {
  await assert.rejects(runPolicyExtractionWorker({
    env: { OCS_RUNTIME: 'production' },
    provider: createPolicyExtractionProvider(),
    onResult: () => {},
  }), /restricted to OCS_RUNTIME=local-development/);
});

test('local worker entrypoint validates the dedicated loopback role before opening a pool', async () => {
  const provider = createPolicyExtractionProvider({ provider: 'openai', model: 'synthetic-test-model', version: 'synthetic-v1', extract: async () => ({ candidates: {} }) });
  const root = await mkdtemp(path.join(os.tmpdir(), 'ocs-policy-worker-entrypoint-'));
  await chmod(root, 0o700);
  try {
  await assert.rejects(runPolicyExtractionWorker({
    env: {
      OCS_RUNTIME: 'local-development',
      OCS_POLICY_WORKER_AGENCY_ID: '11111111-1111-4111-8111-111111111111',
      OCS_LOCAL_DOCUMENT_ROOT: root,
      OCS_POLICY_WORKER_DATABASE_URL: 'postgres://ocs_policy_worker_local:synthetic@203.0.113.10:55432/ocs_local',
    },
    provider,
    onResult: () => {},
  }), /only to loopback hosts/);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test('local worker requires successful read-only identity preflight before opening its processing pool', async () => {
  const provider = createPolicyExtractionProvider({ provider: 'openai', model: 'synthetic-test-model', version: 'synthetic-v1', extract: async () => ({ candidates: {} }) });
  const root = await mkdtemp(path.join(os.tmpdir(), 'ocs-policy-worker-entrypoint-'));
  await chmod(root, 0o700);
  let invoked = false;
  try {
    await assert.rejects(runPolicyExtractionWorker({
      env: {
        OCS_RUNTIME: 'local-development',
        OCS_POLICY_WORKER_AGENCY_ID: '11111111-1111-4111-8111-111111111111',
        OCS_LOCAL_DOCUMENT_ROOT: root,
        OCS_POLICY_WORKER_DATABASE_URL: 'postgres://ocs_policy_worker_local:synthetic@127.0.0.1:55432/ocs_local',
      },
      provider,
      preflight: async () => ({ status: 'blocked', checks: [{ name: 'tenant_identity', status: 'blocked' }] }),
      onResult: () => { invoked = true; },
    }), /failed_checks=tenant_identity/);
    assert.equal(invoked, false);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});
