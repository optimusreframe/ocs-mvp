import { Pool } from 'pg';
import { LOCAL_POLICY_WORKER_ACTOR_ID } from '../db/policy-worker-role.js';
import { assertOcsTestDatabaseUrl } from '../db/local-config.js';
import { createPolicyExtractionProvider } from '../documents/policy-extraction-provider.js';
import { createPolicyExtractionWorker } from '../documents/policy-extraction-worker-core.js';
import { installPolicyExtractionWorkerShutdownHandlers } from '../documents/policy-extraction-worker.js';

const connectionString = assertOcsTestDatabaseUrl(process.env.OCS_POLICY_WORKER_TEST_DATABASE_URL, 'ocs_policy_worker').href;
const agencyId = process.env.OCS_SIGTERM_TEST_AGENCY_ID;
const workerActorId = process.env.OCS_SIGTERM_TEST_WORKER_ACTOR_ID;
const pool = new Pool({ connectionString, max: 1, application_name: 'ocs-policy-worker-sigterm-test' });
const provider = createPolicyExtractionProvider({
  provider: 'anthropic',
  model: 'synthetic-demo-model',
  version: 'ocs-sigterm-test',
  timeoutMs: 10_000,
  extract: () => {
    process.stdout.write('synthetic extraction started\n');
    return new Promise(() => {});
  },
});
const worker = createPolicyExtractionWorker({
  pool,
  documentRoot: process.env.OCS_LOCAL_DOCUMENT_ROOT,
  agencyId,
  workerActorId: workerActorId || LOCAL_POLICY_WORKER_ACTOR_ID,
  provider,
  usageLedger:{
    reapUnstarted:async()=>({releasedCount:0,startedReconciliationCount:0}),
    reserve:async()=>({allowed:true,reservationId:'71111111-1111-4111-8111-111111111111'}),
    markStarted:async()=>({providerStartedAt:new Date().toISOString()}),
    settle:async()=>({status:'settled'}),
    release:async()=>({status:'released'}),
  },
  maxAttempts: 2,
});
const shutdown = installPolicyExtractionWorkerShutdownHandlers();

try {
  const result = await worker.run({ signal: shutdown.controller.signal, pollIntervalMs: 100 });
  await pool.end();
  process.stdout.write(`worker result ${JSON.stringify(result)}\n`);
} catch (error) {
  await pool.end().catch(() => {});
  process.stderr.write('Policy extraction test child failed [details withheld].\n');
  process.exitCode = 1;
} finally {
  shutdown.remove();
}
