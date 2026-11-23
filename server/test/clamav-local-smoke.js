import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import test from 'node:test';
import os from 'node:os';
import path from 'node:path';
import { scanQuarantinedDocument } from '../documents/scanner.js';

const scannerPath = process.env.CLAMSCAN_BIN ?? 'clamscan';
let scannerVersion = null;
try { scannerVersion = execFileSync(scannerPath, ['--version'], { encoding: 'utf8' }).trim(); }
catch { /* A missing local binary is reported as a skip, never as a clean scan. */ }

test('local ClamAV scans quarantined synthetic bytes and fails closed without trusted signatures', {
  skip: scannerVersion ? false : 'ClamAV is not installed in this local environment',
}, async () => {
  const root = await mkdtemp(path.join(os.tmpdir(), 'ocs-clamav-local-smoke-'));
  try {
    const key = 'synthetic-agency/synthetic-document/content.quarantine';
    const file = path.join(root, ...key.split('/'));
    await mkdir(path.dirname(file), { recursive: true, mode: 0o700 });
    const signatures = path.join(root, 'ocs-local-smoke.ndb');
    await writeFile(signatures, 'OCS.Synthetic.Demo:0:*:4f43532d5343414e2d44454d4f\n', { mode: 0o600 });

    const marked = Buffer.from('%PDF-1.4\nOCS-SCAN-DEMO\n%%EOF\n');
    await writeFile(file, marked, { mode: 0o600 });
    const syntheticRejectedWithoutOptIn = await scanQuarantinedDocument({
      documentRoot: root, storageKey: key,
      expectedSha256: createHash('sha256').update(marked).digest('hex'),
      expectedSize: marked.length,
      scannerPath, signatureDatabasePath: signatures,
    });
    assert.deepEqual(syntheticRejectedWithoutOptIn, {
      status: 'unavailable', reason: 'synthetic_signature_database_not_allowed',
    });

    const rejected = await scanQuarantinedDocument({
      documentRoot: root, storageKey: key,
      expectedSha256: createHash('sha256').update(marked).digest('hex'),
      expectedSize: marked.length,
      scannerPath, signatureDatabasePath: signatures, allowSyntheticSignatureDatabase: true,
    });
    assert.deepEqual(rejected, { status: 'rejected', reason: 'malware_detected' });

    const harmless = Buffer.from('%PDF-1.4\nSynthetic safe OCS fixture\n%%EOF\n');
    await writeFile(file, harmless, { mode: 0o600 });
    const clean = await scanQuarantinedDocument({
      documentRoot: root, storageKey: key,
      expectedSha256: createHash('sha256').update(harmless).digest('hex'),
      expectedSize: harmless.length,
      scannerPath, signatureDatabasePath: signatures, allowSyntheticSignatureDatabase: true,
    });
    assert.deepEqual(clean, { status: 'clean', reason: 'scanner_clean' });

    const noDatabase = await scanQuarantinedDocument({
      documentRoot: root, storageKey: key,
      expectedSha256: createHash('sha256').update(harmless).digest('hex'),
      expectedSize: harmless.length,
      scannerPath, signatureDatabasePath: path.join(root, 'missing-signatures.cvd'),
    });
    assert.equal(noDatabase.status, 'unavailable');
    assert.equal(noDatabase.reason, 'signature_freshness_policy_missing');
    assert.match(scannerVersion, /^ClamAV\s/);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});
