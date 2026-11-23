import { createHash } from 'node:crypto';
import { constants } from 'node:fs';
import { mkdtemp, open, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { getTenantScannerSignatureProvenance } from '../tenant-deployment-manifest.js';
import { verifyClamAvSignatureDatabase } from './signature-database.js';
import { assertPrivateStorageAdapter, createLocalPrivateStorageAdapter, normalizePrivateStorageSize, readPrivateStorageObjectVerified } from './private-storage.js';

const sha256Pattern = /^[a-f0-9]{64}$/;
const productionClamAvScanners = new WeakMap();

async function digestFile(filePath) {
  const handle = await open(filePath, constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0));
  try {
    return createHash('sha256').update(await handle.readFile()).digest('hex');
  } finally {
    await handle.close();
  }
}

async function scanWithClamAv(binary, filePath, timeoutMs, databasePath, signal) {
  return new Promise((resolve) => {
    let settled = false;
    let child;
    let requestedResult = null;
    let shutdownTimer;
    const finish = (result) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      clearTimeout(shutdownTimer);
      signal?.removeEventListener('abort', onAbort);
      resolve(result);
    };
    const stop = (result, killSignal) => {
      if (settled || requestedResult) return;
      requestedResult = result;
      if (child && !child.killed) child.kill(killSignal);
      else finish(result);
    };
    const onAbort = () => {
      stop({ status: 'interrupted', reason: 'scanner_shutdown' }, 'SIGTERM');
      if (requestedResult && child) shutdownTimer = setTimeout(() => child.kill('SIGKILL'), 500);
    };
    const timer = setTimeout(() => {
      stop({ status: 'unavailable', reason: 'scanner_timeout' }, 'SIGKILL');
    }, timeoutMs);
    if (signal?.aborted) {
      finish({ status: 'interrupted', reason: 'scanner_shutdown' });
      return;
    }
    signal?.addEventListener('abort', onAbort, { once: true });
    try {
      const args = ['--no-summary', '--infected'];
      if (databasePath) args.push(`--database=${path.resolve(databasePath)}`);
      args.push(filePath);
      child = spawn(binary, args, {
        stdio: 'ignore',
        env: { PATH: process.env.PATH ?? '', HOME: os.tmpdir(), LANG: 'C' },
      });
    } catch {
      finish({ status: 'unavailable', reason: 'scanner_start_failed' });
      return;
    }
    child.once('error', (error) => finish(requestedResult ?? { status: 'unavailable', reason: error.code === 'ENOENT' ? 'scanner_missing' : 'scanner_start_failed' }));
    child.once('close', (code, terminationSignal) => {
      if (requestedResult) return finish(requestedResult);
      if (code === 0 && !terminationSignal) finish({ status: 'clean', reason: 'scanner_clean' });
      else if (code === 1 && !terminationSignal) finish({ status: 'rejected', reason: 'malware_detected' });
      else finish({ status: 'unavailable', reason: terminationSignal ? 'scanner_terminated' : 'scanner_error' });
    });
  });
}

/**
 * Scan one quarantined local blob with ClamAV's clamscan executable.
 * A missing, broken, or timed out scanner never returns a clean result.
 */
export async function scanQuarantinedDocument({
  documentRoot,
  privateStorageAdapter: configuredPrivateStorageAdapter,
  storageKey,
  expectedSha256,
  expectedSize,
  scannerPath = process.env.CLAMSCAN_BIN ?? 'clamscan',
  signatureDatabasePath = process.env.CLAMAV_DATABASE_PATH,
  signatureDatabaseMaxAgeHours = process.env.CLAMAV_MAX_DATABASE_AGE_HOURS,
  signatureDatabaseVerifier = verifyClamAvSignatureDatabase,
  allowSyntheticSignatureDatabase = false,
  timeoutMs = 30_000,
  signal,
}) {
  if (signal && typeof signal.addEventListener !== 'function') throw new TypeError('Scanner cancellation signal is invalid.');
  if (signal?.aborted) return { status: 'interrupted', reason: 'scanner_shutdown' };
  if (!sha256Pattern.test(expectedSha256 ?? '')) throw new Error('Expected SHA-256 digest is invalid.');
  try { expectedSize = normalizePrivateStorageSize(expectedSize); }
  catch { throw new Error('Expected document size is invalid.'); }
  if (expectedSize < 1) throw new Error('Expected document size is invalid.');
  if (!Number.isInteger(timeoutMs) || timeoutMs < 100 || timeoutMs > 5 * 60_000) throw new Error('Scanner timeout is outside the accepted range.');
  if (signatureDatabasePath && path.extname(signatureDatabasePath).toLowerCase() === '.ndb' && !allowSyntheticSignatureDatabase) {
    return { status: 'unavailable', reason: 'synthetic_signature_database_not_allowed' };
  }
  let bytes;
  try {
    const adapter=configuredPrivateStorageAdapter??createLocalPrivateStorageAdapter({root:documentRoot});
    assertPrivateStorageAdapter(adapter);
    bytes = await readPrivateStorageObjectVerified({ adapter, storageKey, expectedSha256, expectedSize });
  } catch (error) {
    if (error.message === 'Private document integrity check failed.') return { status: 'rejected', reason: 'content_digest_mismatch' };
    if (error.message === 'Invalid private storage key.') throw error;
    return { status: 'rejected', reason: 'invalid_quarantined_file' };
  }

  try {
    if (signal?.aborted) return { status: 'interrupted', reason: 'scanner_shutdown' };

    if (!(allowSyntheticSignatureDatabase && signatureDatabasePath && path.extname(signatureDatabasePath).toLowerCase() === '.ndb')) {
      const database=await signatureDatabaseVerifier({databasePath:signatureDatabasePath,maxAgeHours:signatureDatabaseMaxAgeHours});
      if (signal?.aborted) return { status: 'interrupted', reason: 'scanner_shutdown' };
      if(database?.status!=='verified')return {status:'unavailable',reason:database?.reason||'signature_database_unverified'};
    }

    // Scan an immutable private snapshot of the exact verified bytes rather than
    // reopening a mutable path after the digest check.
    const scanDirectory = await mkdtemp(path.join(os.tmpdir(), 'ocs-av-scan-'));
    try {
      const scanPath = path.join(scanDirectory, 'content.scan');
      await writeFile(scanPath, bytes, { flag: 'wx', mode: 0o600 });
      const scanDigest = await digestFile(scanPath);
      if (scanDigest !== expectedSha256) return { status: 'rejected', reason: 'scan_snapshot_mismatch' };
      const scanned = await scanWithClamAv(scannerPath, scanPath, timeoutMs, signatureDatabasePath, signal);
      if (scanned.status === 'clean') {
        const afterDigest = await digestFile(scanPath);
        if (afterDigest !== expectedSha256) return { status: 'rejected', reason: 'scan_snapshot_changed' };
      }
      return scanned;
    } finally {
      await rm(scanDirectory, { recursive: true, force: true });
    }
  } finally {
    bytes.fill(0);
  }
}

/**
 * Bind a production scanner to the reviewed ClamAV implementation and an
 * explicit signature freshness policy. Synthetic verifiers/databases are
 * intentionally unavailable through this adapter.
 */
export function createProductionClamAvScanner({
  scannerPath = process.env.CLAMSCAN_BIN,
  signatureDatabasePath = process.env.CLAMAV_DATABASE_PATH,
  signatureDatabaseMaxAgeHours = process.env.CLAMAV_MAX_DATABASE_AGE_HOURS,
  verifiedTenantDeployment,
} = {}) {
  if (typeof scannerPath !== 'string' || !path.isAbsolute(scannerPath)
    || !['clamscan', 'clamscan.exe'].includes(path.basename(scannerPath).toLowerCase())
    || typeof signatureDatabasePath !== 'string' || !path.isAbsolute(signatureDatabasePath)) {
    throw new Error('Production ClamAV requires an absolute clamscan executable and signature database path.');
  }
  const maxAgeHours = typeof signatureDatabaseMaxAgeHours === 'number'
    ? signatureDatabaseMaxAgeHours
    : Number(signatureDatabaseMaxAgeHours);
  if (!Number.isFinite(maxAgeHours) || maxAgeHours < 1 || maxAgeHours > 48) {
    throw new Error('Production ClamAV signature freshness policy must be between 1 and 48 hours.');
  }
  let provenance;
  try { provenance = getTenantScannerSignatureProvenance({ verified: verifiedTenantDeployment }); }
  catch { throw new Error('Production ClamAV requires the active signed scanner deployment manifest.'); }
  const pinnedProvenanceKeys = new Map(provenance.publicKeys.map(({ keyId, publicKeyPem }) => [keyId, publicKeyPem]));
  const scanner = (request) => scanQuarantinedDocument({
    ...request,
    scannerPath,
    signatureDatabasePath,
    signatureDatabaseMaxAgeHours: maxAgeHours,
    signatureDatabaseVerifier: (options) => verifyClamAvSignatureDatabase({
      ...options,
      provenancePublicKeys: pinnedProvenanceKeys,
      provenanceAudience: provenance.audience,
    }),
    allowSyntheticSignatureDatabase: false,
    timeoutMs: 30_000,
  });
  productionClamAvScanners.set(scanner, provenance);
  return scanner;
}

export function isProductionClamAvScanner(value) {
  return typeof value === 'function' && productionClamAvScanners.has(value);
}

export function assertProductionClamAvScannerMatchesTenantDeployment({ scanner, verifiedTenantDeployment } = {}) {
  const bound = productionClamAvScanners.get(scanner);
  let expected;
  try { expected = getTenantScannerSignatureProvenance({ verified: verifiedTenantDeployment }); }
  catch { throw new Error('Production ClamAV scanner deployment binding is invalid.'); }
  if (!bound || bound.agencyId !== expected.agencyId || bound.deploymentId !== expected.deploymentId
    || bound.deploymentGeneration !== expected.deploymentGeneration || bound.workerRuntimeId !== expected.workerRuntimeId
    || bound.manifestPayloadSha256 !== expected.manifestPayloadSha256 || bound.audience !== expected.audience) {
    throw new Error('Production ClamAV scanner deployment binding is invalid.');
  }
  return true;
}
