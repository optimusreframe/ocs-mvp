import assert from 'node:assert/strict';
import { generateKeyPairSync, sign, createHash } from 'node:crypto';
import test from 'node:test';
import { assertVerifiedTenantWorkerMatches, verifyTenantDeploymentManifestEnvelope } from '../tenant-deployment-manifest.js';
import { createProductionDocumentScannerComposition } from './scanner-worker-production-composition.js';
import { createProductionClamAvScanner } from './scanner.js';

const agencyId = '11111111-1111-4111-8111-111111111111';
const workerRuntimeId = '44444444-4444-4444-8444-444444444444';
const scannerUpdateKeyPair = generateKeyPairSync('ed25519');
const deployment = {
  schemaVersion: 5,
  deploymentId: '22222222-2222-4222-8222-222222222222',
  agencyId,
  generation: 1,
  status: 'active',
  runtimeId: '33333333-3333-4333-8333-333333333333',
  publicOrigin: 'https://agency.example.invalid',
  releaseId: 'ocs-scanner-composition-test',
  resourceBindings: {
    database: 'db:agency-one', objectStorage: 'objects:agency-one', encryptionKeys: 'keys:agency-one',
    workerQueue: 'queue:agency-one', backups: 'backups:agency-one',
  },
  workerRuntimeIds: {
    documentScanner: workerRuntimeId,
    policyExtraction: '55555555-5555-4555-8555-555555555555',
    claimExport: '66666666-6666-4666-8666-666666666666',
    portalDelivery: '77777777-7777-4777-8777-777777777777',
    automationSchedule: '88888888-8888-4888-8888-888888888888',
    backup: '99999999-9999-4999-8999-999999999999',
    idempotencyRetention: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
    rateLimitRetention: 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb',
    policyJobRetention: 'cccccccc-cccc-4ccc-8ccc-cccccccccccc',
    oidcLoginTransactionRetention: 'dddddddd-dddd-4ddd-8ddd-dddddddddddd',
    claimExportRetention: 'eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee',
    contactChallengeExpiry: 'ffffffff-ffff-4fff-8fff-ffffffffffff',
    backupRestoreSessionReconciliation: '12121212-1212-4121-8121-121212121212',
  },
  workerLeasePolicies: Object.fromEntries([
    'documentScanner', 'policyExtraction', 'claimExport', 'portalDelivery', 'automationSchedule', 'backup',
    'idempotencyRetention', 'rateLimitRetention', 'policyJobRetention', 'oidcLoginTransactionRetention',
    'claimExportRetention', 'contactChallengeExpiry', 'backupRestoreSessionReconciliation',
  ].map((kind) => [kind, { ttlMs: 900, heartbeatMs: 200 }])),
  apiRuntimeLeasePolicy: { ttlMs: 900, heartbeatMs: 200 },
  scannerSignatureProvenance: { publicKeys: [{
    keyId: 'synthetic-scanner-update-key',
    publicKeyPem: scannerUpdateKeyPair.publicKey.export({ type: 'spki', format: 'pem' }),
  }] },
};
const signingKeys = generateKeyPairSync('ed25519');
const payload = Buffer.from(JSON.stringify(deployment));
const authenticatedDeployment = verifyTenantDeploymentManifestEnvelope({
  payload,
  signature: sign(null, payload, signingKeys.privateKey),
  keyId: 'scanner-composition-test',
  trustedPublicKeys: new Map([['scanner-composition-test', signingKeys.publicKey]]),
});
const verifiedDeployment = assertVerifiedTenantWorkerMatches({
  verified: authenticatedDeployment, agencyId, publicOrigin: deployment.publicOrigin,
  workerKind: 'document-scanner', workerRuntimeId, releaseId: deployment.releaseId,
});
const context = Object.freeze({
  runtime: 'production', workerKind: 'document-scanner', agencyId,
  workerRuntimeId, releaseId: deployment.releaseId, tenantDeployment: verifiedDeployment,
});

function databaseFor({ marker = { id: agencyId, status: 'active', database_resource_id: 'db:agency-one' }, onConnect = () => {} } = {}) {
  const statements = [];
  const database = {
    statements,
    async connect() {
      onConnect();
      return {
        async query(sql, values) {
          statements.push(sql);
          if (sql.includes('app_scanner_runtime_identity_matches')) {
            return { rows: [{ matches: marker?.id === values[0] && marker?.status === 'active' && marker?.database_resource_id === values[1] }] };
          }
          return { rows: [] };
        },
        release() {},
      };
    },
  };
  return database;
}

function privateStorage(resourceId = 'objects:agency-one') {
  return Object.freeze({
    kind: 'synthetic-private-store', resourceId,
    async read() { return Buffer.from('synthetic'); },
    async write() {},
    async remove() {},
  });
}

test('scanner production composition validates signed DB marker and private storage binding before creating worker', async () => {
  let closed = 0;
  const database = databaseFor();
  const composition = await createProductionDocumentScannerComposition({
    context, database, databaseResourceId: 'db:agency-one', privateStorageAdapter: privateStorage(), close: async () => { closed += 1; },
    scan: createProductionClamAvScanner({ scannerPath: '/usr/bin/clamscan', signatureDatabasePath: '/var/lib/clamav', signatureDatabaseMaxAgeHours: 24, verifiedTenantDeployment: context.tenantDeployment }),
  });
  assert.ok(database.statements.includes('BEGIN READ ONLY'));
  assert.ok(database.statements.some((sql) => sql.includes('app_scanner_runtime_identity_matches')));
  assert.equal(closed, 0);
  await composition.close();
  await composition.close();
  assert.equal(closed, 1);
});

test('scanner production composition rejects an arbitrary function that could forge a clean result', async () => {
  let connected = false;
  let closed = 0;
  await assert.rejects(createProductionDocumentScannerComposition({
    context,
    database: databaseFor({ onConnect: () => { connected = true; } }),
    databaseResourceId: 'db:agency-one',
    privateStorageAdapter: privateStorage(),
    close: async () => { closed += 1; },
    scan: async () => ({ status: 'clean' }),
  }), /resources are invalid/);
  assert.equal(connected, false);
  assert.equal(closed, 1);
});

test('scanner production composition rejects updater pins bound to another signed agency generation', async () => {
  const nextGeneration = { ...deployment, generation: deployment.generation + 1 };
  const nextPayload = Buffer.from(JSON.stringify(nextGeneration));
  const nextVerified = assertVerifiedTenantWorkerMatches({
    verified: verifyTenantDeploymentManifestEnvelope({
      payload: nextPayload, signature: sign(null, nextPayload, signingKeys.privateKey),
      keyId: 'scanner-composition-test', trustedPublicKeys: new Map([['scanner-composition-test', signingKeys.publicKey]]),
    }),
    agencyId, publicOrigin: deployment.publicOrigin, workerKind: 'document-scanner',
    workerRuntimeId, releaseId: deployment.releaseId,
  });
  const scan = createProductionClamAvScanner({
    scannerPath: '/usr/bin/clamscan', signatureDatabasePath: '/var/lib/clamav',
    signatureDatabaseMaxAgeHours: 24, verifiedTenantDeployment: nextVerified,
  });
  let connected = false;
  let closed = 0;
  await assert.rejects(createProductionDocumentScannerComposition({
    context, database: databaseFor({ onConnect: () => { connected = true; } }),
    databaseResourceId: 'db:agency-one', privateStorageAdapter: privateStorage(),
    close: async () => { closed += 1; }, scan,
  }), /resources are invalid/);
  assert.equal(connected, false);
  assert.equal(closed, 1);
});

test('production ClamAV adapter requires absolute resources and a bounded explicit freshness policy', () => {
  assert.throws(() => createProductionClamAvScanner({ scannerPath: 'clamscan', signatureDatabasePath: '/var/lib/clamav', signatureDatabaseMaxAgeHours: 24 }), /absolute clamscan executable/);
  assert.throws(() => createProductionClamAvScanner({ scannerPath: process.execPath, signatureDatabasePath: '/var/lib/clamav', signatureDatabaseMaxAgeHours: 24 }), /absolute clamscan executable/);
  assert.throws(() => createProductionClamAvScanner({ scannerPath: '/usr/bin/clamscan', signatureDatabasePath: 'clamdb', signatureDatabaseMaxAgeHours: 24 }), /absolute clamscan executable/);
  assert.throws(() => createProductionClamAvScanner({ scannerPath: '/usr/bin/clamscan', signatureDatabasePath: '/var/lib/clamav', signatureDatabaseMaxAgeHours: 0 }), /between 1 and 48 hours/);
  assert.throws(() => createProductionClamAvScanner({ scannerPath: '/usr/bin/clamscan', signatureDatabasePath: '/var/lib/clamav', signatureDatabaseMaxAgeHours: 72 }), /between 1 and 48 hours/);
  assert.throws(() => createProductionClamAvScanner({ scannerPath: '/usr/bin/clamscan', signatureDatabasePath: '/var/lib/clamav', signatureDatabaseMaxAgeHours: 24 }), /active signed scanner deployment manifest/);
  assert.doesNotThrow(() => createProductionClamAvScanner({ scannerPath: '/usr/bin/clamscan', signatureDatabasePath: '/var/lib/clamav', signatureDatabaseMaxAgeHours: 24, verifiedTenantDeployment: context.tenantDeployment }));
});

test('scanner production composition closes and refuses a database resource ID that differs from the signed manifest', async () => {
  let connected = false;
  let closed = 0;
  await assert.rejects(createProductionDocumentScannerComposition({
    context,
    database: databaseFor({ onConnect: () => { connected = true; } }),
    databaseResourceId: 'db:agency-two',
    privateStorageAdapter: privateStorage(),
    close: async () => { closed += 1; },
  }), /resources are invalid/);
  assert.equal(connected, false);
  assert.equal(closed, 1);
});

test('scanner production composition closes and refuses storage bound to another signed agency', async () => {
  let connected = false;
  let closed = 0;
  await assert.rejects(createProductionDocumentScannerComposition({
    context,
    database: databaseFor({ onConnect: () => { connected = true; } }),
    databaseResourceId: 'db:agency-one',
    privateStorageAdapter: privateStorage('objects:agency-two'),
    close: async () => { closed += 1; },
  }), /resources are invalid/);
  assert.equal(connected, false);
  assert.equal(closed, 1);
});

test('scanner production composition closes when the database identity marker names another agency resource', async () => {
  let closed = 0;
  await assert.rejects(createProductionDocumentScannerComposition({
    context,
    database: databaseFor({ marker: { id: agencyId, status: 'active', database_resource_id: 'db:agency-two' } }),
    databaseResourceId: 'db:agency-one',
    privateStorageAdapter: privateStorage(),
    close: async () => { closed += 1; },
  }), /resources are invalid/);
  assert.equal(closed, 1);
});

test('scanner production composition refuses a deployment context that names another agency', async () => {
  let connected = false;
  let closed = 0;
  const wrongContext = Object.freeze({ ...context, agencyId: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa' });
  await assert.rejects(createProductionDocumentScannerComposition({
    context: wrongContext,
    database: databaseFor({ onConnect: () => { connected = true; } }),
    databaseResourceId: 'db:agency-one',
    privateStorageAdapter: privateStorage(),
    close: async () => { closed += 1; },
  }), /resources are invalid/);
  assert.equal(connected, false);
  assert.equal(closed, 1);
});

test('verified scanner candidate checks Document, source AV and source profile queues before reporting idle',async()=>{
 const database=databaseFor(),controller=new AbortController(),events=[];
 const composition=await createProductionDocumentScannerComposition({context,database,databaseResourceId:'db:agency-one',privateStorageAdapter:privateStorage(),close:async()=>{},scan:createProductionClamAvScanner({scannerPath:'/usr/bin/clamscan',signatureDatabasePath:'/var/lib/clamav',signatureDatabaseMaxAgeHours:24,verifiedTenantDeployment:context.tenantDeployment})});
 try{assert.deepEqual(await composition.run({signal:controller.signal,onResult:event=>{events.push(event);controller.abort()}}),{status:'stopped',processed:0});for(const name of ['app_lease_document_scan_job','app_lease_template_source_scan','app_lease_template_source_profile','app_lease_agency_logo_scan'])assert(database.statements.some(sql=>sql.includes(name)),name+' must be discovered');assert.deepEqual(events,[{eventType:'document.scan',status:'idle'}]);}finally{controller.abort();await composition.close()}
});
test('verified candidate routes source scan observations through its pinned scanner and aborts before profile',async()=>{
 const controller=new AbortController(),events=[],statements=[],bytes=Buffer.from('Synthetic source bytes'),sha=createHash('sha256').update(bytes).digest('hex');let leased=false;
 const database=databaseFor(),connect=database.connect;database.connect=async()=>{const db=await connect();return{async query(sql,values){statements.push({sql,values});if(sql.includes('app_lease_template_source_scan')&&!leased){leased=true;return{rows:[{asset_id:'21270000-1111-4111-8111-111111111111',source_version:1,content_sha256:sha,byte_size:bytes.length,renderer_profile:'acroform-text-v1',storage_key:'synthetic/source.quarantine',lease_token:'21270000-1111-4111-8111-222222222222',attempt:1}]}}if(sql.includes('app_finish_template_source_scan'))return{rows:[{status:'unavailable',retry_after_seconds:15}]};return db.query(sql,values)},release:()=>db.release()}};
 const store={...privateStorage(),async read(){return Buffer.from(bytes)}},scan=createProductionClamAvScanner({scannerPath:'/ocs-synthetic-missing-t2127/clamscan',signatureDatabasePath:'/ocs-synthetic-missing-t2127/signatures',signatureDatabaseMaxAgeHours:24,verifiedTenantDeployment:context.tenantDeployment}),composition=await createProductionDocumentScannerComposition({context,database,databaseResourceId:'db:agency-one',privateStorageAdapter:store,close:async()=>{},scan});
 try{assert.deepEqual(await composition.run({signal:controller.signal,onResult:e=>{events.push(e);controller.abort()}}),{status:'stopped',processed:1});assert.deepEqual(events,[{eventType:'template_source.scan',status:'unavailable'}]);const finished=statements.find(s=>s.sql.includes('app_finish_template_source_scan'));assert.equal(finished.values[0],agencyId);assert.equal(finished.values[5],'unavailable');assert(!statements.some(s=>s.sql.includes('app_lease_template_source_profile')));assert(!JSON.stringify(events).includes('quarantine'));}finally{controller.abort();await composition.close()}
});
