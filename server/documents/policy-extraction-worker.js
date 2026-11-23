import { Pool } from 'pg';
import { pathToFileURL } from 'node:url';
import path from 'node:path';
import { LOCAL_POLICY_WORKER_ACTOR_ID } from '../db/policy-worker-role.js';
import { assertOcsLocalDatabaseUrl, localPolicyWorkerDatabaseUrl } from '../db/local-config.js';
import { runLocalOperationSafely } from '../safe-operational-error.js';
import { createPolicyExtractionProvider } from './policy-extraction-provider.js';
import { createPolicyExtractionWorker } from './policy-extraction-worker-core.js';
import { runPolicyExtractionRuntimePreflight } from './policy-extraction-runtime-preflight.js';

const localPolicyExtractionStatuses = new Set(['idle','succeeded','queued','failed','interrupted','disabled','stopped']);

export function formatLocalPolicyExtractionStatus(result) {
  return `policy extraction worker: ${localPolicyExtractionStatuses.has(result?.status) ? result.status : 'unknown'}`;
}

function assertPrivateRoot(root) {
  if (typeof root !== 'string' || !path.isAbsolute(root)) throw new Error('Set OCS_LOCAL_DOCUMENT_ROOT to an absolute private storage path.');
  const relative = path.relative(process.cwd(), path.resolve(root));
  if (relative === '' || (!relative.startsWith(`..${path.sep}`) && relative !== '..' && !path.isAbsolute(relative))) {
    throw new Error('Private document storage must be outside the application workspace.');
  }
}

export async function runPolicyExtractionWorker({
  provider = createPolicyExtractionProvider(),
  usageLedgerFactory,
  preflight = runPolicyExtractionRuntimePreflight,
  env = process.env,
  signal,
  onResult = (result) => process.stdout.write(`${formatLocalPolicyExtractionStatus(result)}\n`),
} = {}) {
  if (env.OCS_RUNTIME !== 'local-development') throw new Error('Policy extraction worker is restricted to OCS_RUNTIME=local-development.');
  if (!provider || typeof provider.enabled !== 'boolean') throw new TypeError('Policy extraction worker requires an explicit provider object.');
  if (!provider.enabled) return Object.freeze({ status: 'disabled', processed: 0 });

  const agencyId = env.OCS_POLICY_WORKER_AGENCY_ID;
  if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(agencyId ?? '')) {
    throw new Error('Set OCS_POLICY_WORKER_AGENCY_ID to one configured local agency.');
  }
  const documentRoot = env.OCS_LOCAL_DOCUMENT_ROOT;
  assertPrivateRoot(documentRoot);
  const databaseUrl = assertOcsLocalDatabaseUrl(localPolicyWorkerDatabaseUrl({ env }), 'ocs_policy_worker_local');
  const readiness = await preflight({ env, provider });
  if (readiness?.status !== 'ready') {
    const failedChecks = readiness?.checks?.filter((item) => item.status !== 'ready').map((item) => item.name).join(',') || 'unknown';
    throw new Error(`Policy extraction worker preflight is blocked; failed_checks=${failedChecks}.`);
  }
  if(typeof usageLedgerFactory!=='function')throw new Error('Enabled policy extraction requires an approved AI usage ledger configuration.');
  const pool = new Pool({ connectionString: databaseUrl.href, max: 1, application_name: 'ocs-local-policy-extraction-worker' });
  try {
    const usageLedger=await usageLedgerFactory({pool,agencyId,workerActorId:LOCAL_POLICY_WORKER_ACTOR_ID});
    const worker = createPolicyExtractionWorker({
      pool,
      documentRoot,
      agencyId,
      workerActorId: LOCAL_POLICY_WORKER_ACTOR_ID,
      provider,
      usageLedger,
    });
    return await worker.run({ signal, onResult });
  } catch {
    throw new Error('Policy extraction worker stopped after a local processing error.');
  } finally {
    await pool.end();
  }
}

export function installPolicyExtractionWorkerShutdownHandlers({ controller = new AbortController(), processObject = process } = {}) {
  if (!(controller instanceof AbortController) || !processObject || typeof processObject.once !== 'function' || typeof processObject.removeListener !== 'function') {
    throw new TypeError('Policy extraction worker shutdown handling requires an abort controller and process-like event source.');
  }
  const shutdown = () => controller.abort();
  processObject.once('SIGINT', shutdown);
  processObject.once('SIGTERM', shutdown);
  return Object.freeze({ controller, remove: () => {
    processObject.removeListener('SIGINT', shutdown);
    processObject.removeListener('SIGTERM', shutdown);
  } });
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  const shutdown = installPolicyExtractionWorkerShutdownHandlers();
  try {
    await runLocalOperationSafely('Policy extraction worker', async () => {
      const result = await runPolicyExtractionWorker({ signal: shutdown.controller.signal });
      if (result.status === 'disabled') process.stdout.write('Policy extraction worker not started: provider is none; no database connection was opened.\n');
    });
  } finally {
    shutdown.remove();
  }
}
