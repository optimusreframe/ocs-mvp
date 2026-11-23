import { mkdtemp, readFile, readdir, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { randomBytes, randomUUID } from 'node:crypto';
import pg from 'pg';
import { buildApp } from '../app.js';
import { assertOcsLocalDatabasePair, assertOcsTestDatabaseUrl, localAdminDatabaseUrl, localAppDatabaseUrl } from '../db/local-config.js';
import { applyMigrationAtomically } from '../db/migration-runner.js';
import { createDocumentScanWorker } from '../documents/scan-worker.js';
import { formatSafeOperationalFailure } from '../safe-operational-error.js';

process.env.OCS_RUNTIME = 'local-development';

const { Client, Pool } = pg;
const agencyId = '11111111-1111-4111-8111-111111111111';
const clientId = '21111111-1111-4111-8111-111111111111';
const migrationDirectory = fileURLToPath(new URL('../db/migrations/', import.meta.url));
const suffix = randomBytes(5).toString('hex');
const dbName = `ocs_test_${process.pid}_${suffix}`;
const scannerRole = `ocs_scan_test_${process.pid}_${suffix}`;
const port = Number(process.env.OCS_POLICY_FIXTURE_PORT || 4199);
if (!Number.isInteger(port) || port < 1024 || port > 65535) throw new Error('OCS_POLICY_FIXTURE_PORT must be a valid local port.');

const source = assertOcsLocalDatabasePair({ adminDatabaseUrl: localAdminDatabaseUrl(), appDatabaseUrl: localAppDatabaseUrl() });
const adminSource = new Client({ connectionString: source.adminUrl.href, application_name: 'ocs-policy-browser-fixture-admin' });
const testAdminUrl = new URL(source.adminUrl.href);
testAdminUrl.pathname = `/${dbName}`;
const testAppUrl = new URL(source.appUrl.href);
testAppUrl.pathname = `/${dbName}`;
assertOcsTestDatabaseUrl(testAdminUrl.href, 'ocs_admin');
assertOcsTestDatabaseUrl(testAppUrl.href, 'ocs_app');

let databaseCreated = false;
let scannerRoleCreated = false;
let api;
let pool;
let scannerPool;
let fixtureDocumentRoot;
let finishShutdown;
const shutdownRequested = new Promise((resolve) => { finishShutdown = resolve; });
function waitForShutdown() {
  process.once('SIGINT', finishShutdown);
  process.once('SIGTERM', finishShutdown);
  return shutdownRequested;
}
function withKey(actor, key = randomUUID()) { return { 'x-ocs-demo-actor': actor, 'idempotency-key': key }; }
async function requireStatus(response, expected, label) {
  if (response.statusCode !== expected) throw new Error(`${label} failed with HTTP ${response.statusCode}.`);
  return response.json();
}

try {
  await adminSource.connect();
  await adminSource.query(`CREATE DATABASE "${dbName}"`);
  databaseCreated = true;
  const migrationClient = new Client({ connectionString: testAdminUrl.href, application_name: 'ocs-policy-browser-fixture-migrate' });
  try {
    await migrationClient.connect();
    await migrationClient.query('CREATE TABLE schema_migrations (name text PRIMARY KEY, checksum text, applied_at timestamptz NOT NULL DEFAULT now())');
    const names = (await readdir(migrationDirectory)).filter((name) => name.endsWith('.sql')).sort();
    for (const name of names) await applyMigrationAtomically(migrationClient, name, await readFile(path.join(migrationDirectory, name), 'utf8'));
    await migrationClient.query(await readFile(new URL('../db/seed.sql', import.meta.url), 'utf8'));
  } finally { await migrationClient.end(); }

  const password = randomBytes(32).toString('base64url');
  const passwordLiteral = (await adminSource.query('SELECT quote_literal($1) AS value', [password])).rows[0].value;
  await adminSource.query(`CREATE ROLE "${scannerRole}" LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOINHERIT NOREPLICATION NOBYPASSRLS PASSWORD ${passwordLiteral}`);
  scannerRoleCreated = true;
  await adminSource.query(`GRANT ocs_scanner TO "${scannerRole}"`);
  const scannerIdentityClient = new Client({ connectionString: testAdminUrl.href, application_name: 'ocs-policy-browser-fixture-scanner-identity' });
  try {
    await scannerIdentityClient.connect();
    await scannerIdentityClient.query('INSERT INTO document_scan_worker_identities(agency_id,db_role,worker_actor_id) VALUES($1,$2,$3)', [agencyId, scannerRole, '00000000-0000-4000-8000-000000000018']);
  } finally { await scannerIdentityClient.end(); }

  fixtureDocumentRoot = await mkdtemp(path.join(os.tmpdir(), 'ocs-policy-browser-fixture-'));
  pool = new Pool({ connectionString: testAppUrl.href, max: 3, application_name: 'ocs-policy-browser-fixture-api' });
  scannerPool = new Pool({ connectionString: (() => {
    const url = new URL(testAppUrl.href);
    url.username = scannerRole;
    url.password = password;
    url.searchParams.set('options', '-c role=ocs_scanner');
    return url.href;
  })(), max: 1, application_name: 'ocs-policy-browser-fixture-scanner' });
  api = await buildApp({ pool, documentRoot: fixtureDocumentRoot, globalRateLimitMax: 10000 });
  api.post('/__test/shutdown', async (_request, reply) => {
    setTimeout(finishShutdown, 50);
    return reply.code(202).send({ status: 'stopping' });
  });

  const admin = withKey('admin-a');
  const adjuster = withKey('adjuster-a');
  const accessPolicies = await requireStatus(await api.inject({ method: 'GET', url: '/v1/agency/access-policies', headers: admin }), 200, 'read role policies');
  const adjusterPolicy = accessPolicies.items.find((item) => item.role === 'adjuster');
  if (adjusterPolicy?.mortgageVisibility !== 'visible') {
    await requireStatus(await api.inject({ method: 'PATCH', url: '/v1/agency/access-policies/adjuster', headers: { ...withKey('admin-a'), 'if-match': `"${adjusterPolicy.version}"` }, payload: { mortgageVisibility: 'visible' } }), 200, 'enable synthetic mortgage visibility');
  }

  const document = await requireStatus(await api.inject({
    method: 'POST', url: `/v1/clients/${clientId}/policy-documents`, headers: admin,
    payload: { fileName: 'synthetic-policy-browser-fixture.pdf', mediaType: 'application/pdf' },
  }), 201, 'create synthetic policy document');
  const pdf = Buffer.from('%PDF-1.7\nSynthetic browser fixture only.\n', 'ascii');
  await requireStatus(await api.inject({
    method: 'POST', url: `/v1/clients/${clientId}/policy-documents/${document.id}/content`,
    headers: { ...withKey('admin-a'), 'content-type': 'application/octet-stream', 'x-ocs-file-media-type': 'application/pdf', 'idempotency-key': randomUUID() }, payload: pdf,
  }), 201, 'upload synthetic quarantined policy');
  const scanner = createDocumentScanWorker({ pool: scannerPool, documentRoot: fixtureDocumentRoot, agencyId, documentId: document.id, scan: async () => ({ status: 'clean', reason: 'synthetic_browser_fixture' }) });
  const scan = await scanner.processOne();
  if (scan.status !== 'clean') throw new Error('Synthetic policy scan did not complete cleanly.');

  const candidates = {
    property: {
      addressLine1: { value: '100 Synthetic Intake Way', confidence: 0.93, sourcePage: 1 },
      city: { value: 'Orlando', confidence: 0.91, sourcePage: 1 },
      region: { value: 'FL', confidence: 0.99, sourcePage: 1 },
      postalCode: { value: '32801', confidence: 0.85, sourcePage: 1 },
    },
    policy: {
      carrierName: { value: 'Synthetic Carrier', confidence: 0.9, sourcePage: 1 },
      policyNumber: { value: 'SYN-POLICY-BROWSER-001', confidence: 0.94, sourcePage: 1 },
      effectiveDate: { value: '2026-01-01', confidence: 0.98, sourcePage: 1 },
    },
    claim: {
      lossType: { value: 'wind', confidence: 0.8, sourcePage: 1 },
      lossDate: { value: '2026-09-01', confidence: 0.72, sourcePage: 1 },
    },
  };
  const root = `/v1/clients/${clientId}/policy-documents/${document.id}/extraction-drafts`;
  const draft = await requireStatus(await api.inject({ method: 'POST', url: root, headers: adjuster, payload: { candidates } }), 201, 'create synthetic extraction draft');
  const submitted = await requireStatus(await api.inject({ method: 'POST', url: `${root}/${draft.id}/submit`, headers: { ...withKey('adjuster-a'), 'if-match': '"1"' }, payload: {} }), 200, 'submit synthetic draft for review');
  const approved = await requireStatus(await api.inject({
    method: 'POST', url: `${root}/${draft.id}/review`, headers: { ...withKey('admin-a'), 'if-match': `"${submitted.version}"` },
    payload: { decision: 'approve', acceptedFields: ['property.addressLine1', 'property.city', 'property.region', 'property.postalCode', 'policy.carrierName', 'policy.policyNumber', 'policy.effectiveDate', 'claim.lossType', 'claim.lossDate'], reviewNote: 'Synthetic browser verification approval.' },
  }), 200, 'approve synthetic extraction fields');
  if (approved.status !== 'approved') throw new Error('Synthetic extraction draft was not approved.');

  await api.listen({ host: '127.0.0.1', port });
  process.stdout.write(`Temporary policy apply browser fixture ready at http://127.0.0.1:${port}; synthetic document=${document.id}; approved draft=${draft.id}; client=${clientId}.\n`);
  process.stdout.write(`Use Vite with OCS_LOCAL_API_TARGET=http://127.0.0.1:${port}; stop with POST http://127.0.0.1:${port}/__test/shutdown; temporary DB, role, and documents are removed on close.\n`);
  await waitForShutdown();
} catch (error) {
  process.stderr.write(formatSafeOperationalFailure('Policy apply browser fixture', error));
  const detail = String(error?.message || '').replace(/(?:postgres(?:ql)?:\/\/)[^\s]*/gi, 'postgres://[redacted]').replace(/password\s*=\s*[^\s;]+/gi, 'password=[redacted]');
  if (detail) process.stderr.write(`Fixture diagnostic: ${detail.slice(0, 300)}\n`);
  process.exitCode = 1;
} finally {
  if (api) await api.close().catch(() => {});
  if (scannerPool) await scannerPool.end().catch(() => {});
  if (pool) await pool.end().catch(() => {});
  if (fixtureDocumentRoot) await rm(fixtureDocumentRoot, { recursive: true, force: true }).catch(() => {});
  if (databaseCreated) {
    await adminSource.query('SELECT pg_terminate_backend(pid) FROM pg_stat_activity WHERE datname=$1 AND pid<>pg_backend_pid()', [dbName]).catch(() => {});
    await adminSource.query(`DROP DATABASE "${dbName}"`).catch((error) => {
      process.stderr.write(formatSafeOperationalFailure('Policy browser fixture database cleanup', error));
      process.exitCode = 1;
    });
  }
  if (scannerRoleCreated) {
    await adminSource.query(`REVOKE ocs_scanner FROM "${scannerRole}"`).catch(() => {});
    await adminSource.query(`DROP ROLE "${scannerRole}"`).catch((error) => {
      process.stderr.write(formatSafeOperationalFailure('Policy browser fixture scanner cleanup', error));
      process.exitCode = 1;
    });
  }
  await adminSource.end().catch(() => {});
  if (databaseCreated) process.stdout.write(`Temporary policy browser fixture ${dbName} closed.\n`);
}
