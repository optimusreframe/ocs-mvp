import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { createHash, generateKeyPairSync, sign } from 'node:crypto';
import { chmod, mkdtemp, mkdir, rm, symlink, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { createProductionClamAvScanner, scanQuarantinedDocument } from '../documents/scanner.js';
import { verifyClamAvSignatureDatabase } from '../documents/signature-database.js';
import { assertScannerRuntimeReady } from '../documents/scan-worker.js';
import { assertVerifiedTenantWorkerMatches, verifyTenantDeploymentManifestEnvelope } from '../tenant-deployment-manifest.js';
import { formatSafeOperationalFailure } from '../safe-operational-error.js';

const root = await mkdtemp(path.join(os.tmpdir(), 'ocs-scanner-tests-'));
const key = 'agency-demo/document-demo/content.quarantine';
const content = Buffer.from('%PDF-1.4\nSynthetic fixture only\n%%EOF\n');
const hash = createHash('sha256').update(content).digest('hex');
const filePath = path.join(root, ...key.split('/'));
const stubPath = path.join(root, 'clamscan-stub.mjs');
await mkdir(path.dirname(filePath), { recursive: true, mode: 0o700 });
await writeFile(filePath, content, { mode: 0o600 });
await writeFile(stubPath, `#!/usr/bin/env node\nimport { readFileSync } from 'node:fs';\nconst file = process.argv.at(-1);\nconst bytes = readFileSync(file);\nprocess.exit(bytes.includes(Buffer.from('DEMO-EICAR-MARKER')) ? 1 : 0);\n`, { mode: 0o700 });
await chmod(stubPath, 0o700);
const signatureDatabaseVerifier=async()=>({status:'verified'});
const updaterKeyId='synthetic-clamav-wrapper-v1';
const updaterKeyPair=generateKeyPairSync('ed25519');
const updaterPublicKeyPem=updaterKeyPair.publicKey.export({type:'spki',format:'pem'});
const scannerManifest={
  schemaVersion:5,deploymentId:'22222222-2222-4222-8222-222222222222',agencyId:'11111111-1111-4111-8111-111111111111',
  generation:1,status:'active',runtimeId:'33333333-3333-4333-8333-333333333333',
  publicOrigin:'https://agency.example.invalid',releaseId:'ocs-scanner-provenance-test',
  resourceBindings:{database:'db:scanner-provenance-test',objectStorage:'objects:scanner-provenance-test',encryptionKeys:'keys:scanner-provenance-test',workerQueue:'queue:scanner-provenance-test',backups:'backups:scanner-provenance-test'},
  workerRuntimeIds:{
    documentScanner:'44444444-4444-4444-8444-444444444444',policyExtraction:'55555555-5555-4555-8555-555555555555',
    claimExport:'66666666-6666-4666-8666-666666666666',portalDelivery:'77777777-7777-4777-8777-777777777777',
    automationSchedule:'88888888-8888-4888-8888-888888888888',backup:'99999999-9999-4999-8999-999999999999',
    idempotencyRetention:'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',rateLimitRetention:'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb',
    policyJobRetention:'cccccccc-cccc-4ccc-8ccc-cccccccccccc',oidcLoginTransactionRetention:'dddddddd-dddd-4ddd-8ddd-dddddddddddd',
    claimExportRetention:'eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee',contactChallengeExpiry:'ffffffff-ffff-4fff-8fff-ffffffffffff',
    backupRestoreSessionReconciliation:'12121212-1212-4121-8121-121212121212',
  },
  workerLeasePolicies:Object.fromEntries(['documentScanner','policyExtraction','claimExport','portalDelivery','automationSchedule','backup','idempotencyRetention','rateLimitRetention','policyJobRetention','oidcLoginTransactionRetention','claimExportRetention','contactChallengeExpiry','backupRestoreSessionReconciliation'].map((field)=>[field,{ttlMs:900,heartbeatMs:200}])),
  apiRuntimeLeasePolicy:{ttlMs:900,heartbeatMs:200},
  scannerSignatureProvenance:{publicKeys:[{keyId:updaterKeyId,publicKeyPem:updaterPublicKeyPem}]},
};
const scannerManifestSigningKeyPair=generateKeyPairSync('ed25519');
const scannerManifestPayload=Buffer.from(JSON.stringify(scannerManifest));
const verifiedScannerManifest=assertVerifiedTenantWorkerMatches({
  verified:verifyTenantDeploymentManifestEnvelope({
    payload:scannerManifestPayload,signature:sign(null,scannerManifestPayload,scannerManifestSigningKeyPair.privateKey),
    keyId:'synthetic-scanner-manifest',trustedPublicKeys:new Map([['synthetic-scanner-manifest',scannerManifestSigningKeyPair.publicKey]]),
  }),
  agencyId:scannerManifest.agencyId,publicOrigin:scannerManifest.publicOrigin,workerKind:'document-scanner',
  workerRuntimeId:scannerManifest.workerRuntimeIds.documentScanner,releaseId:scannerManifest.releaseId,
});
const scannerProvenanceAudience=`ocs-docscan-v1:${scannerManifest.agencyId}:${scannerManifest.deploymentId}:${scannerManifest.generation}:${scannerManifest.workerRuntimeIds.documentScanner}`;

test.after(async () => rm(root, { recursive: true, force: true }));

test('scanner reports clean only after the scanner returns its clean exit code', async () => {
  const result = await scanQuarantinedDocument({ documentRoot: root, storageKey: key, expectedSha256: hash, expectedSize: content.length, scannerPath: stubPath, signatureDatabaseVerifier });
  assert.deepEqual(result, { status: 'clean', reason: 'scanner_clean' });
});

test('scanner reads and verifies a private storage adapter without a filesystem root', async () => {
  const adapter={
    kind:'synthetic-private-object-store',
    async write(){},
    async read(request){assert.deepEqual(request,{storageKey:key,expectedSha256:hash,expectedSize:content.length});return Buffer.from(content)},
    async remove(){},
  };
  const result=await scanQuarantinedDocument({privateStorageAdapter:adapter,storageKey:key,expectedSha256:hash,expectedSize:content.length,scannerPath:stubPath,signatureDatabaseVerifier});
  assert.deepEqual(result,{status:'clean',reason:'scanner_clean'});
  const corrupted=await scanQuarantinedDocument({privateStorageAdapter:{...adapter,async read(){return Buffer.from('corrupted')}},storageKey:key,expectedSha256:hash,expectedSize:content.length,scannerPath:stubPath,signatureDatabaseVerifier});
  assert.deepEqual(corrupted,{status:'rejected',reason:'content_digest_mismatch'});
});

test('scanner zeroes verified source bytes after copying them to the private scan snapshot', async () => {
  const sourceBytes = Buffer.from(content);
  const adapter = {
    kind: 'synthetic-private-object-store',
    async write() {},
    async read() { return sourceBytes; },
    async remove() {},
  };
  const result = await scanQuarantinedDocument({ privateStorageAdapter: adapter, storageKey: key, expectedSha256: hash, expectedSize: content.length, scannerPath: stubPath, signatureDatabaseVerifier });

  assert.deepEqual(result, { status: 'clean', reason: 'scanner_clean' });
  assert.deepEqual(sourceBytes, Buffer.alloc(content.length), 'verified source bytes should be zeroed once the private snapshot has been scanned');
});

test('scanner zeroes verified source bytes when shutdown happens after storage read', async () => {
  const sourceBytes = Buffer.from(content);
  const controller = new AbortController();
  const adapter = { kind: 'synthetic-private-object-store', async write() {}, async read() { return sourceBytes; }, async remove() {} };
  const result = await scanQuarantinedDocument({
    privateStorageAdapter: adapter, storageKey: key, expectedSha256: hash, expectedSize: content.length,
    scannerPath: stubPath, signal: controller.signal,
    signatureDatabaseVerifier: async () => { controller.abort(); return { status: 'verified' }; },
  });

  assert.deepEqual(result, { status: 'interrupted', reason: 'scanner_shutdown' });
  assert.deepEqual(sourceBytes, Buffer.alloc(content.length));
});

test('malware result is rejected and scanner absence remains unavailable', async () => {
  const infected = Buffer.from('%PDF-1.4\nDEMO-EICAR-MARKER\n%%EOF\n');
  await writeFile(filePath, infected, { mode: 0o600 });
  const infectedResult = await scanQuarantinedDocument({ documentRoot: root, storageKey: key, expectedSha256: createHash('sha256').update(infected).digest('hex'), expectedSize: infected.length, scannerPath: stubPath, signatureDatabaseVerifier });
  assert.deepEqual(infectedResult, { status: 'rejected', reason: 'malware_detected' });
  const missingResult = await scanQuarantinedDocument({ documentRoot: root, storageKey: key, expectedSha256: createHash('sha256').update(infected).digest('hex'), expectedSize: infected.length, scannerPath: path.join(root, 'missing-clamscan'), signatureDatabaseVerifier });
  assert.deepEqual(missingResult, { status: 'unavailable', reason: 'scanner_missing' });
});

test('scanner rejects digest mismatches and storage traversal before invoking the scanner', async () => {
  const mismatch = await scanQuarantinedDocument({ documentRoot: root, storageKey: key, expectedSha256: '0'.repeat(64), expectedSize: content.length, scannerPath: stubPath });
  assert.deepEqual(mismatch, { status: 'rejected', reason: 'content_digest_mismatch' });
  await assert.rejects(scanQuarantinedDocument({ documentRoot: root, storageKey: '../outside', expectedSha256: hash, expectedSize: content.length, scannerPath: stubPath }), /Invalid private storage key/);
});

test('scanner rejects a symlinked tenant directory before invoking ClamAV', async () => {
  const symlinkRoot = await mkdtemp(path.join(os.tmpdir(), 'ocs-scanner-symlink-test-'));
  try {
    const target = path.join(symlinkRoot, 'actual-tenant');
    await mkdir(target, { mode: 0o700 });
    const bytes = Buffer.from('%PDF-1.4\nSynthetic symlink fixture\n%%EOF\n');
    await writeFile(path.join(target, 'content.quarantine'), bytes, { mode: 0o600 });
    await symlink(target, path.join(symlinkRoot, 'tenant'), 'dir');
    const result = await scanQuarantinedDocument({
      documentRoot: symlinkRoot,
      storageKey: 'tenant/content.quarantine',
      expectedSha256: createHash('sha256').update(bytes).digest('hex'),
      expectedSize: bytes.length,
      scannerPath: stubPath,
      signatureDatabaseVerifier,
    });
    assert.deepEqual(result, { status: 'rejected', reason: 'invalid_quarantined_file' });
  } finally {
    await rm(symlinkRoot, { recursive: true, force: true });
  }
});

test('synthetic signature databases cannot be used by the worker default scanner', async () => {
  const result = await scanQuarantinedDocument({
    documentRoot: root, storageKey: key, expectedSha256: hash, expectedSize: content.length, scannerPath: stubPath,
    signatureDatabasePath: path.join(root, 'ocs-test-only.ndb'),
  });
  assert.deepEqual(result, { status: 'unavailable', reason: 'synthetic_signature_database_not_allowed' });
});

test('scanner timeout never returns a clean result', async () => {
  await writeFile(filePath, content, { mode: 0o600 });
  const slowPath = path.join(root, 'slow-scanner.mjs');
  await writeFile(slowPath, '#!/usr/bin/env node\nsetTimeout(() => process.exit(0), 2000);\n', { mode: 0o700 });
  await chmod(slowPath, 0o700);
  const result = await scanQuarantinedDocument({ documentRoot: root, storageKey: key, expectedSha256: hash, expectedSize: content.length, scannerPath: slowPath, timeoutMs: 100, signatureDatabaseVerifier });
  assert.deepEqual(result, { status: 'unavailable', reason: 'scanner_timeout' });
});

test('scanner shutdown interrupts the child process and pre-aborted work never starts ClamAV', async () => {
  const neverStarted = path.join(root, 'must-not-start.mjs');
  await writeFile(neverStarted, '#!/usr/bin/env node\nprocess.exit(0);\n', { mode: 0o700 });
  await chmod(neverStarted, 0o700);
  const alreadyAborted = new AbortController();
  alreadyAborted.abort();
  assert.deepEqual(await scanQuarantinedDocument({ documentRoot: root, storageKey: key, expectedSha256: hash, expectedSize: content.length, scannerPath: neverStarted, signatureDatabaseVerifier, signal: alreadyAborted.signal }), { status: 'interrupted', reason: 'scanner_shutdown' });

  const slowPath = path.join(root, 'interruptible-scanner.mjs');
  await writeFile(slowPath, '#!/usr/bin/env node\nprocess.on("SIGTERM",()=>{});\nsetInterval(()=>{},1000);\n', { mode: 0o700 });
  await chmod(slowPath, 0o700);
  const controller = new AbortController();
  const scanning = scanQuarantinedDocument({ documentRoot: root, storageKey: key, expectedSha256: hash, expectedSize: content.length, scannerPath: slowPath, signatureDatabaseVerifier, signal: controller.signal });
  setTimeout(() => controller.abort(), 100);
  assert.deepEqual(await scanning, { status: 'interrupted', reason: 'scanner_shutdown' });
});

test('scanner never reports clean without an explicit signature freshness policy', async () => {
  const result=await scanQuarantinedDocument({documentRoot:root,storageKey:key,expectedSha256:hash,expectedSize:content.length,scannerPath:stubPath,signatureDatabasePath:''});
  assert.deepEqual(result,{status:'unavailable',reason:'signature_database_path_required'});
});

test('production scanner adapter ignores caller attempts to replace the signature verifier or enable synthetic signatures', async () => {
  let injectedVerifierCalled = false;
  const scanner = createProductionClamAvScanner({
    scannerPath: '/usr/bin/clamscan',
    signatureDatabasePath: path.join(root, 'missing-official-signature-directory'),
    signatureDatabaseMaxAgeHours: 24,
    verifiedTenantDeployment: verifiedScannerManifest,
  });
  const result = await scanner({
    documentRoot: root,
    storageKey: key,
    expectedSha256: hash,
    expectedSize: content.length,
    signatureDatabasePath: path.join(root, 'synthetic.ndb'),
    signatureDatabaseMaxAgeHours: 48,
    signatureDatabaseVerifier: async () => { injectedVerifierCalled = true; return { status: 'verified' }; },
    allowSyntheticSignatureDatabase: true,
    timeoutMs: 100,
  });
  assert.deepEqual(result, { status: 'unavailable', reason: 'signature_database_unavailable' });
  assert.equal(injectedVerifierCalled, false);
});

test('scanner worker startup fails before opening a database when signatures are not ready', async () => {
  await assert.rejects(assertScannerRuntimeReady({databasePath:'',maxAgeHours:24}),/signature database is not ready \(signature_database_path_required\)/);
  const child=spawnSync(process.execPath,[path.resolve('server/documents/scan-worker.js')],{
    cwd:process.cwd(),encoding:'utf8',timeout:3_000,
    env:{PATH:process.env.PATH??'',HOME:process.env.HOME??'',OCS_RUNTIME:'local-development',OCS_SCANNER_AGENCY_ID:'11111111-1111-4111-8111-111111111111',OCS_LOCAL_DOCUMENT_ROOT:path.join(os.tmpdir(),'ocs-private-scanner-preflight')},
  });
  assert.equal(child.status,1,child.stdout+child.stderr);
  assert.equal(child.stderr,'Scanner worker failed [code=UNSPECIFIED].\n');
  assert.doesNotMatch(child.stdout,/OCS local scanner worker started/,'startup must fail before announcing readiness');
  assert.doesNotMatch(child.stderr,/ECONNREFUSED|connect ECONN/);
});

test('scanner worker error formatting allows only operational codes',()=>{
  const privateMessage='signature path=/private/account/clamav and secret=synthetic';
  assert.equal(formatSafeOperationalFailure('Scanner worker',Object.assign(new Error(privateMessage),{code:'EACCES'})),'Scanner worker failed [code=EACCES].\n');
  assert.equal(formatSafeOperationalFailure('Scanner worker',new Error(privateMessage)),'Scanner worker failed [code=UNSPECIFIED].\n');
});

test('signature database verification checks official archives, integrity, and freshness', async () => {
  const databaseRoot=path.join(root,'fresh-signatures');await mkdir(databaseRoot,{mode:0o700});
  const infoStub=path.join(root,'sigtool-info-stub.mjs');
  await writeFile(infoStub,`#!/usr/bin/env node\nimport {readFileSync} from 'node:fs';\nimport path from 'node:path';\nconst file=process.argv.at(-1).slice('--info='.length);\nconst text=readFileSync(file,'utf8');\nconst base=path.basename(file);\nconst version=base.startsWith('main')?'63':base.startsWith('daily')?'28163':'339';\nconst build=text.includes('stale')?'20 Oct 2026 00:00 +0000':'23 Oct 2026 17:00 +0000';\nprocess.stdout.write('Build time: '+build+'\\nVersion: '+version+'\\nVerification OK.\\n');\n`,{mode:0o700});await chmod(infoStub,0o700);
  await writeFile(path.join(databaseRoot,'main.cvd'),'fresh main',{mode:0o600});
  await writeFile(path.join(databaseRoot,'daily.cvd'),'fresh daily',{mode:0o600});
  await writeFile(path.join(databaseRoot,'bytecode.cvd'),'fresh bytecode',{mode:0o600});
  await writeFile(path.join(databaseRoot,'main-63.cvd.sign'),'synthetic bounded detached signature',{mode:0o600});
  await writeFile(path.join(databaseRoot,'daily-28163.cvd.sign'),'synthetic bounded detached signature',{mode:0o600});
  await writeFile(path.join(databaseRoot,'bytecode-339.cvd.sign'),'synthetic bounded detached signature',{mode:0o600});
  const now=Date.parse('2026-10-23T18:00:00Z');
  const loosePolicy=await verifyClamAvSignatureDatabase({databasePath:databaseRoot,maxAgeHours:72,sigtoolPath:infoStub,now});
  assert.deepEqual(loosePolicy,{status:'unavailable',reason:'signature_freshness_policy_missing'});
  const fresh=await verifyClamAvSignatureDatabase({databasePath:databaseRoot,maxAgeHours:24,sigtoolPath:infoStub,now});
  assert.deepEqual(fresh,{status:'verified',dailyBuildTime:Date.parse('2026-10-23T17:00:00Z'),maxAgeHours:24,archiveCount:3});
  await writeFile(path.join(databaseRoot,'main-64.cvd.sign'),'orphan detached signature',{mode:0o600});
  const orphan=await verifyClamAvSignatureDatabase({databasePath:databaseRoot,maxAgeHours:24,sigtoolPath:infoStub,now});
  assert.deepEqual(orphan,{status:'unavailable',reason:'signature_database_sidecar_unpaired'});
  await rm(path.join(databaseRoot,'main-64.cvd.sign'));
  await writeFile(path.join(databaseRoot,'daily.cvd'),'stale daily',{mode:0o600});
  const stale=await verifyClamAvSignatureDatabase({databasePath:databaseRoot,maxAgeHours:24,sigtoolPath:infoStub,now});
  assert.deepEqual(stale,{status:'unavailable',reason:'signature_database_stale'});
  await writeFile(path.join(databaseRoot,'daily.cvd'),'fresh daily',{mode:0o600});
  await writeFile(path.join(databaseRoot,'custom.ndb'),'unofficial signature',{mode:0o600});
  const unofficial=await verifyClamAvSignatureDatabase({databasePath:databaseRoot,maxAgeHours:24,sigtoolPath:infoStub,now});
  assert.deepEqual(unofficial,{status:'unavailable',reason:'untrusted_signature_database_entry'});
});

test('signature verifier blocks incomplete archives, unverified CVD output, and future build timestamps', async () => {
  const databaseRoot=path.join(root,'signature-verification-edges');await mkdir(databaseRoot,{mode:0o700});
  const infoStub=path.join(root,'sigtool-verification-edge-stub.mjs');
  await writeFile(infoStub,`#!/usr/bin/env node
import {readFileSync} from 'node:fs';
import path from 'node:path';
const file=process.argv.at(-1).slice('--info='.length);
const text=readFileSync(file,'utf8');
const base=path.basename(file);
const version=base.startsWith('main')?'63':base.startsWith('daily')?'28163':'339';
const build=text.includes('future')?'24 Oct 2026 00:00 +0000':'23 Oct 2026 17:00 +0000';
process.stdout.write('Build time: '+build+'\\nVersion: '+version+'\\n'+(text.includes('invalid-signature')?'':'Verification OK.\\n'));
`,{mode:0o700});await chmod(infoStub,0o700);
  const now=Date.parse('2026-10-23T18:00:00Z');
  const archive=(name,contents='synthetic valid-verifier fixture')=>writeFile(path.join(databaseRoot,name),contents,{mode:0o600});
  await archive('main.cvd');await archive('daily.cvd');
  assert.deepEqual(await verifyClamAvSignatureDatabase({databasePath:databaseRoot,maxAgeHours:24,sigtoolPath:infoStub,now}),
    {status:'unavailable',reason:'required_signature_archives_missing'},'main and daily are insufficient without bytecode');

  await archive('bytecode.cvd');
  await archive('daily.cvd','invalid-signature fixture');
  assert.deepEqual(await verifyClamAvSignatureDatabase({databasePath:databaseRoot,maxAgeHours:24,sigtoolPath:infoStub,now}),
    {status:'unavailable',reason:'signature_archive_verification_failed'},'CVD without successful signature verification cannot pass as fresh');

  await archive('daily.cvd','future timestamp fixture');
  assert.deepEqual(await verifyClamAvSignatureDatabase({databasePath:databaseRoot,maxAgeHours:24,sigtoolPath:infoStub,now}),
    {status:'unavailable',reason:'signature_database_time_invalid'},'future-dated database metadata fails closed');
});

test('CLD provenance requires an external Ed25519 trust anchor and updater metadata must be protected', async () => {
  const databaseRoot=path.join(root,'freshclam-cld-fixture');await mkdir(databaseRoot,{mode:0o700});
  const infoStub=path.join(root,'sigtool-cld-info-stub.mjs');
  const fixedInfoScript=`#!/usr/bin/env node
const file=process.argv.at(-1).slice('--info='.length);
const base=file.split('/').at(-1);
const version=base.startsWith('main')?'63':base.startsWith('daily')?'28163':'339';
process.stdout.write('Build time: 23 Oct 2026 17:00 +0000\\nVersion: '+version+'\\n'+(file.endsWith('.cvd')?'Verification OK.\\n':''));
`;
  await writeFile(infoStub,fixedInfoScript,{mode:0o700});await chmod(infoStub,0o700);
  const archiveBytes=Buffer.from('synthetic local CLD fixture');
  for(const name of ['main.cld','daily.cld','bytecode.cld','freshclam.dat','mirrors.dat']) await writeFile(path.join(databaseRoot,name),archiveBytes,{mode:0o600});
  const now=Date.parse('2026-10-23T18:00:00Z');
  const fresh=await verifyClamAvSignatureDatabase({databasePath:databaseRoot,maxAgeHours:24,sigtoolPath:infoStub,now});
  assert.deepEqual(fresh,{status:'unavailable',reason:'signature_database_provenance_unverified'},
    'a protected directory and parseable metadata do not attest that FreshClam produced the CLD archives');

  const pinnedKeys=new Map([[updaterKeyId,updaterPublicKeyPem]]);
  const audience=scannerProvenanceAudience;
  const writeAttestation=async (fileNames, targetAudience=audience, issuedAt=now, buildTime=Date.parse('2026-10-23T17:00:00Z')) => {
    const versions={main:63,daily:28163,bytecode:339};
    const records=fileNames.map((name) => ({
      name,
      sha256:createHash('sha256').update(archiveBytes).digest('hex'),
      sizeBytes:archiveBytes.length,
      buildTime,
      version:versions[name.split('.')[0]],
    }));
    const payload=JSON.stringify({
      schema:'ocs-clamav-update-attestation-v1',
      issuer:'ocs-freshclam-update-wrapper-v1',
      audience:targetAudience,
      issuedAt,
      archives:records,
    });
    const payloadBytes=Buffer.from(payload);
    const envelope={keyId:updaterKeyId,payload:payloadBytes.toString('base64'),signature:sign(null,payloadBytes,updaterKeyPair.privateKey).toString('base64')};
    await writeFile(path.join(databaseRoot,'ocs-clamav-update-attestation.json'),JSON.stringify(envelope),{mode:0o600});
  };
  await writeAttestation(['main.cld','daily.cld','bytecode.cld']);
  assert.deepEqual(await verifyClamAvSignatureDatabase({
    databasePath:databaseRoot,maxAgeHours:24,sigtoolPath:infoStub,now,
    provenancePublicKeys:pinnedKeys,provenanceAudience:audience,
  }),{status:'verified',dailyBuildTime:Date.parse('2026-10-23T17:00:00Z'),maxAgeHours:24,archiveCount:3},
  'a valid signed attestation is bound to the configured external trust anchor, audience, exact archive hashes and sigtool metadata');
  assert.deepEqual(await verifyClamAvSignatureDatabase({
    databasePath:databaseRoot,maxAgeHours:24,sigtoolPath:infoStub,now,
    provenancePublicKeys:pinnedKeys,provenanceAudience:'another-scanner',
  }),{status:'unavailable',reason:'signature_database_provenance_unverified'},'attestation for another scanner audience is rejected');
  const productionClamScanner=path.join(root,'clamscan');
  await writeFile(productionClamScanner,'#!/usr/bin/env node\nprocess.exit(0);\n',{mode:0o700});await chmod(productionClamScanner,0o700);
  const productionNow=Date.now();
  const productionBuildTime=Date.parse(new Date(productionNow).toUTCString());
  const priorSigtool=process.env.SIGTOOL_BIN;
  await writeFile(infoStub,`#!/usr/bin/env node
const file=process.argv.at(-1).slice('--info='.length);
const base=file.split('/').at(-1);
const version=base.startsWith('main')?'63':base.startsWith('daily')?'28163':'339';
process.stdout.write('Build time: ${new Date(productionBuildTime).toUTCString()}\\nVersion: '+version+'\\n'+(file.endsWith('.cvd')?'Verification OK.\\n':''));
`,{mode:0o700});await chmod(infoStub,0o700);
  process.env.SIGTOOL_BIN=infoStub;
  await writeAttestation(['main.cld','daily.cld','bytecode.cld'],audience,productionNow,productionBuildTime);
  try {
    const scanner=createProductionClamAvScanner({
      scannerPath:productionClamScanner,
      signatureDatabasePath:databaseRoot,signatureDatabaseMaxAgeHours:24,
      verifiedTenantDeployment:verifiedScannerManifest,
    });
    assert.deepEqual(await scanner({documentRoot:root,storageKey:key,expectedSha256:hash,expectedSize:content.length}),
      {status:'clean',reason:'scanner_clean'},'production adapter derives pins and audience from the exact verified worker manifest');
  } finally {
    if(priorSigtool===undefined)delete process.env.SIGTOOL_BIN;
    else process.env.SIGTOOL_BIN=priorSigtool;
    await writeFile(infoStub,fixedInfoScript,{mode:0o700});await chmod(infoStub,0o700);
  }
  assert.throws(() => createProductionClamAvScanner({
    scannerPath:productionClamScanner,signatureDatabasePath:databaseRoot,signatureDatabaseMaxAgeHours:24,
  }),/active signed scanner deployment manifest/,'a raw unbound scanner cannot choose the updater trust key');
  await rm(path.join(databaseRoot,'main.cld'));await rm(path.join(databaseRoot,'daily.cld'));await rm(path.join(databaseRoot,'bytecode.cld'));
  for(const name of ['main.cvd','daily.cvd','bytecode.cld']) await writeFile(path.join(databaseRoot,name),archiveBytes,{mode:0o600});
  await writeAttestation(['main.cvd','daily.cvd','bytecode.cld']);
  assert.deepEqual(await verifyClamAvSignatureDatabase({
    databasePath:databaseRoot,maxAgeHours:24,sigtoolPath:infoStub,now,
    provenancePublicKeys:pinnedKeys,provenanceAudience:audience,
  }),{status:'verified',dailyBuildTime:Date.parse('2026-10-23T17:00:00Z'),maxAgeHours:24,archiveCount:3},
  'mixed CVD/CLD sets are allowed only when CVD integrity and the signed update attestation both pass');

  await rm(path.join(databaseRoot,'main.cvd'));await rm(path.join(databaseRoot,'daily.cvd'));await rm(path.join(databaseRoot,'bytecode.cld'));
  for(const name of ['main.cld','daily.cld','bytecode.cld']) await writeFile(path.join(databaseRoot,name),archiveBytes,{mode:0o600});
  await writeAttestation(['main.cld','daily.cld','bytecode.cld']);
  await writeFile(path.join(databaseRoot,'daily.cld'),'tampered CLD fixture',{mode:0o600});
  assert.deepEqual(await verifyClamAvSignatureDatabase({
    databasePath:databaseRoot,maxAgeHours:24,sigtoolPath:infoStub,now,
    provenancePublicKeys:pinnedKeys,provenanceAudience:audience,
  }),{status:'unavailable',reason:'signature_database_provenance_unverified'},'archive mutation invalidates the signed provenance');
  await writeFile(path.join(databaseRoot,'daily.cld'),archiveBytes,{mode:0o600});

  for(const metadataName of ['freshclam.dat','mirrors.dat']){
    const metadataPath=path.join(databaseRoot,metadataName);
    await chmod(metadataPath,0o666);
    assert.deepEqual(await verifyClamAvSignatureDatabase({databasePath:databaseRoot,maxAgeHours:24,sigtoolPath:infoStub,now}),
      {status:'unavailable',reason:'signature_database_entry_invalid'},`${metadataName} cannot be group/world writable`);
    await chmod(metadataPath,0o600);
  }
});
