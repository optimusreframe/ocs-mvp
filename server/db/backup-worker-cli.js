import { pathToFileURL } from 'node:url';
import path from 'node:path';
import { assertBackupWorkerLeaseAdapter } from './backup-worker-lease.js';
import { assertBackupWorkerComposition } from './backup-worker-composition.js';
import { productionBackupWorkerRegistry } from './backup-worker-production-registry.js';
import { assertBackupWorkerCompositionRegistered, parseBackupWorkerRuntimeConfig, resolveRegisteredBackupWorkerComposition } from './backup-worker-runtime-config.js';
import { safeOperationalErrorCode } from '../safe-operational-error.js';
import { writeRetentionWorkerObservation } from '../retention-worker-observation.js';
import { PRODUCTION_WORKER_SHUTDOWN_TIMEOUT_MS, runWithProductionRuntimeLease } from '../runtime-lease-supervisor.js';
import { getBackupWorkerRuntimeLease } from './backup-worker-runtime-config.js';

const ARTIFACT_ID = /^[a-f0-9-]{36}$/;
const MODES = new Set(['backup', 'retention', 'restore']);

function invalid() {
  throw new Error('Backup worker command or composition is invalid or unavailable.');
}

function observeBackupRetention(stderr, details) {
  try { writeRetentionWorkerObservation(stderr, { worker: 'backup-retention', ...details }); } catch {}
}

export function parseBackupWorkerCliArguments(argv = []) {
  if (!Array.isArray(argv) || argv.some((value) => typeof value !== 'string' || /[\u0000-\u001f\u007f]/.test(value))) invalid();
  if (argv.length === 1 && argv[0] === '--help') return Object.freeze({ help: true });
  if (argv.length < 1 || !MODES.has(argv[0])) invalid();
  const mode = argv[0];
  const options = new Map();
  for (let index = 1; index < argv.length; index += 1) {
    const key = argv[index];
    const value = argv[index + 1];
    if (!['--artifact-id', '--batch-size'].includes(key) || !value || value.startsWith('--') || options.has(key)) invalid();
    options.set(key, value);
    index += 1;
  }
  if (mode === 'retention') {
    if (options.has('--artifact-id')) invalid();
    const batchSize = Number(options.get('--batch-size') ?? '250');
    if (!Number.isSafeInteger(batchSize) || batchSize < 1 || batchSize > 1000) invalid();
    return Object.freeze({ mode, batchSize });
  }
  if (options.has('--batch-size') || !ARTIFACT_ID.test(options.get('--artifact-id') ?? '')) invalid();
  return Object.freeze({ mode, artifactId: options.get('--artifact-id') });
}

function validateComposition(composition, mode) {
  if (!composition || typeof composition !== 'object' || Array.isArray(composition)
    || composition.kind !== 'ocs-backup-worker-composition'
    || !composition.lease || typeof composition.lease.runExclusive !== 'function'
    || typeof composition[mode] !== 'function' || typeof composition.close !== 'function') invalid();
  try { assertBackupWorkerLeaseAdapter(composition.lease); } catch { invalid(); }
  try { assertBackupWorkerComposition(composition); } catch { invalid(); }
  return composition;
}

function safeSummary(mode, result) {
  if (!result || typeof result !== 'object' || Array.isArray(result)) invalid();
  if (mode === 'backup') {
    const { artifactId, keyId, sha256, byteSize, objectVersion, catalogRevision, recovered } = result;
    if (!ARTIFACT_ID.test(artifactId ?? '') || !/^[A-Za-z0-9._-]{1,32}$/.test(keyId ?? '')
      || !/^[a-f0-9]{64}$/.test(sha256 ?? '') || !Number.isSafeInteger(byteSize) || byteSize < 1
      || typeof objectVersion !== 'string' || !/^[A-Za-z0-9._:-]{1,128}$/.test(objectVersion)
      || !Number.isSafeInteger(catalogRevision) || catalogRevision < 1 || typeof recovered !== 'boolean') invalid();
    return Object.freeze({ mode, status: 'completed', recovered });
  }
  if (mode === 'retention') {
    const { examined, deleted, pending, skipped, failed, hasMore } = result;
    if (![examined, deleted, pending, skipped, failed].every((value) => Number.isSafeInteger(value) && value >= 0)
      || typeof hasMore !== 'boolean') invalid();
    return Object.freeze({ mode, status: 'completed' });
  }
  const { artifactId, objectVersion, sha256, tableCount, rowCount, restored } = result;
  if (!ARTIFACT_ID.test(artifactId ?? '') || typeof objectVersion !== 'string' || !/^[A-Za-z0-9._:-]{1,128}$/.test(objectVersion)
    || !/^[a-f0-9]{64}$/.test(sha256 ?? '') || !Number.isSafeInteger(tableCount) || tableCount < 1
    || !Number.isSafeInteger(rowCount) || rowCount < 0 || restored !== true) invalid();
  return Object.freeze({ mode, status: 'completed', restored });
}

export async function runBackupWorkerCli({ argv = [], env = process.env, resolveComposition, signal, stdout = process.stdout, stderr = process.stderr,
  shutdownTimeoutMs = PRODUCTION_WORKER_SHUTDOWN_TIMEOUT_MS,
  onShutdownTimeout = () => {
    stderr.write('Backup worker shutdown exceeded its safety deadline; terminating the process.\n');
    process.exit(1);
  } } = {}) {
  let request;
  try { request = parseBackupWorkerCliArguments(argv); } catch {
    stderr.write('Backup worker command is invalid. Use --help for the accepted local command shape.\n');
    return 64;
  }
  if (request.help) {
    stdout.write('OCS backup worker (separate process): backup --artifact-id UUID | restore --artifact-id UUID | retention [--batch-size 1..1000]\n');
    stdout.write('Execution requires an explicitly composed production adapter set and a durable fencing lease. No service is started by the web API.\n');
    return 0;
  }
  if (!env || typeof env !== 'object' || env.OCS_RUNTIME !== 'production' || env.OCS_BACKUP_WORKER_ENABLED !== '1') {
    stderr.write('Backup worker is disabled. Production runtime and explicit OCS_BACKUP_WORKER_ENABLED=1 are required.\n');
    return 78;
  }
  if (typeof resolveComposition !== 'function') {
    stderr.write('Backup worker has no production composition; no database, key provider, or storage service was contacted.\n');
    return 78;
  }
  if (signal?.aborted) {
    stderr.write('Backup worker stopped before preparing its composition.\n');
    return 130;
  }
  let composition;
  let compositionClosed = false;
  let exitCode = 1;
  let successSummary = null;
  const retentionStartedAt = request.mode === 'retention' ? performance.now() : null;
  if (retentionStartedAt !== null) observeBackupRetention(stderr, { status: 'started' });
  try {
    const candidate = await resolveComposition(Object.freeze({ ...request, ...(signal ? { signal } : {}) }));
    try { composition = validateComposition(candidate, request.mode); }
    catch (error) {
      if (typeof candidate?.close === 'function') {
        try { await candidate.close(); } catch {}
      }
      throw error;
    }
    if (signal?.aborted) {
      const runtimeLease = getBackupWorkerRuntimeLease(composition);
      if (runtimeLease) await runWithProductionRuntimeLease({
        composition: { run: async () => Object.freeze({ status: 'stopped', processed: 0 }),
          close: async () => { compositionClosed = true; await composition.close(); } },
        lease: runtimeLease.lease, leaseProvider: runtimeLease.provider,
        heartbeatIntervalMs: runtimeLease.heartbeatIntervalMs,
        initialRemainingLeaseMs: runtimeLease.initialRemainingLeaseMs,
        shutdownTimeoutMs, onShutdownTimeout,
        signal,
      });
      stderr.write('Backup worker stopped before starting a job.\n');
      exitCode = 130;
    } else {
      const jobId = request.mode === 'retention' ? 'backup-retention' : `backup-${request.mode}-${request.artifactId}`;
      const executeJob = async (jobSignal) => composition.lease.runExclusive({ jobId, mode: request.mode }, async (fence) => {
        if (jobSignal?.aborted) {
          const interrupted = new Error('Backup worker stopped before entering the job.');
          interrupted.code = 'BACKUP_WORKER_INTERRUPTED';
          throw interrupted;
        }
        if (!fence || !Number.isSafeInteger(fence.generation) || fence.generation < 1
          || typeof fence.leaseId !== 'string' || !/^[A-Za-z0-9._:-]{1,128}$/.test(fence.leaseId)
          || typeof fence.assertCurrent !== 'function' || typeof fence.commit !== 'function') invalid();
        await fence.assertCurrent();
        const output = await composition[request.mode](Object.freeze({ ...request, fence, ...(jobSignal ? { signal: jobSignal } : {}) }));
        await fence.assertCurrent();
        if (jobSignal?.aborted) {
          const interrupted = new Error('Backup worker stopped after its current operation.');
          interrupted.code = 'BACKUP_WORKER_INTERRUPTED';
          throw interrupted;
        }
        return safeSummary(request.mode, output);
      });
      const runtimeLease = getBackupWorkerRuntimeLease(composition);
      const result = runtimeLease ? await runWithProductionRuntimeLease({
        composition: {
          run: ({ signal: runtimeSignal }) => executeJob(runtimeSignal),
          close: async () => { compositionClosed = true; await composition.close(); },
        },
        lease: runtimeLease.lease, leaseProvider: runtimeLease.provider,
        heartbeatIntervalMs: runtimeLease.heartbeatIntervalMs,
        initialRemainingLeaseMs: runtimeLease.initialRemainingLeaseMs,
        shutdownTimeoutMs, onShutdownTimeout,
        signal,
      }) : await executeJob(signal);
      if (result?.status === 'lease-lost' || result?.status === 'stopped') {
        if (result.status === 'lease-lost') throw new Error('Backup runtime lease was lost.');
        exitCode = 130;
      } else {
      if (result === null) {
        if (retentionStartedAt !== null) observeBackupRetention(stderr, {
          status: 'stopped', durationMs: Math.max(0, Math.round(performance.now() - retentionStartedAt)),
        });
        stderr.write('Another worker holds the required lease; no job was started.\n');
        exitCode = 75;
      } else {
        if (retentionStartedAt !== null) observeBackupRetention(stderr, {
          status: 'completed',
          durationMs: Math.max(0, Math.round(performance.now() - retentionStartedAt)),
        });
        successSummary = JSON.stringify(result);
        exitCode = 0;
      }
      }
    }
  } catch (error) {
    if (request.mode === 'retention') observeBackupRetention(stderr, {
      status: signal?.aborted || error?.code === 'BACKUP_WORKER_INTERRUPTED' ? 'stopped' : 'failed',
      code: signal?.aborted || error?.code === 'BACKUP_WORKER_INTERRUPTED' ? undefined : safeOperationalErrorCode(error),
      durationMs: Math.max(0, Math.round(performance.now() - retentionStartedAt)),
    });
    if (signal?.aborted || error?.code === 'BACKUP_WORKER_INTERRUPTED') {
      stderr.write('Backup worker stopped cooperatively; an adapter that ignores cancellation may finish its current operation.\n');
      exitCode = 130;
    } else {
      stderr.write('Backup worker failed closed. Inspect restricted operational logs; details are not printed here.\n');
      exitCode = 1;
    }
  } finally {
    if (composition) {
      try { if (!compositionClosed) await composition.close(); }
      catch {
        stderr.write('Backup worker composition did not close cleanly; details are withheld.\n');
        exitCode = 1;
      }
    }
  }
  if (exitCode === 0 && successSummary !== null) {
    try { stdout.write(`${successSummary}\n`); }
    catch {
      stderr.write('Backup worker could not write its bounded completion summary.\n');
      exitCode = 1;
    }
  }
  return exitCode;
}

const invokedPath = process.argv[1] ? path.resolve(process.argv[1]) : '';
if (invokedPath && import.meta.url === pathToFileURL(invokedPath).href) {
  const argv = process.argv.slice(2);
  let exitCode;
  let resolveComposition;
  if (process.env.OCS_RUNTIME === 'production' && process.env.OCS_BACKUP_WORKER_ENABLED === '1'
    && !(argv.length === 1 && argv[0] === '--help')) {
    try {
      const config = parseBackupWorkerRuntimeConfig(process.env);
      assertBackupWorkerCompositionRegistered({ config, registry: productionBackupWorkerRegistry });
      resolveComposition = ({ signal } = {}) => resolveRegisteredBackupWorkerComposition({ config, registry: productionBackupWorkerRegistry, signal });
    } catch {
      process.stderr.write('Backup worker has no valid static production composition; no provider, database, or secret service was contacted.\n');
      exitCode = 78;
    }
  }
  const shutdownController = new AbortController();
  const onSigint = () => shutdownController.abort('SIGINT');
  const onSigterm = () => shutdownController.abort('SIGTERM');
  process.once('SIGINT', onSigint);
  process.once('SIGTERM', onSigterm);
  try {
    if (exitCode === undefined) exitCode = await runBackupWorkerCli({ argv, resolveComposition, signal: shutdownController.signal });
  } finally {
    process.removeListener('SIGINT', onSigint);
    process.removeListener('SIGTERM', onSigterm);
  }
  process.exitCode = exitCode;
}
