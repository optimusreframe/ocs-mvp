import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { lstat, mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { PRODUCTION_RUNTIME_COMPOSITION_SELECTOR } from '../server/production-runtime-environment.js';
import { assertReleaseBundleManifest, verifyReleaseBundleContents } from './release-bundle-integrity.mjs';
import { verifyReleaseWorkerCandidates } from './verify-release-worker-candidates.mjs';

const workspaceRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

function invalid() {
  throw new Error('Release runtime verifier requires a content-addressed local bundle directory.');
}

function productionProbeEnvironment() {
  return {
    PATH: process.env.PATH ?? '',
    NODE_ENV: 'production',
    OCS_RUNTIME: 'production',
    OCS_AGENCY_ID: '11111111-1111-4111-8111-111111111111',
    OCS_RUNTIME_ID: '21111111-1111-4111-8111-111111111111',
    OCS_DEPLOYMENT_GENERATION: '1',
    OCS_RELEASE_ID: 'bundle-runtime-probe',
    OCS_AGENCY_API_RUNTIME_LEASE_TTL_MS: '30000',
    OCS_AGENCY_API_RUNTIME_LEASE_HEARTBEAT_MS: '5000',
    DATABASE_URL: 'postgres://ocs_app@database.example.invalid/ocs?sslmode=verify-full',
    OCS_PUBLIC_ORIGIN: 'https://ocs.example.invalid',
    OCS_OIDC_ISSUER: 'https://identity.example.invalid',
    OCS_OIDC_AUTHORIZATION_ENDPOINT: 'https://identity.example.invalid/authorize',
    OCS_OIDC_TOKEN_ENDPOINT: 'https://identity.example.invalid/token',
    OCS_OIDC_JWKS_URI: 'https://identity.example.invalid/keys',
    OCS_OIDC_REDIRECT_URI: 'https://ocs.example.invalid/v1/auth/oidc/callback',
    OCS_OIDC_REQUIRED_ACR: 'synthetic-mfa',
    OCS_OIDC_REQUIRED_AMR: 'pwd,mfa',
    OCS_OIDC_CLIENT_ID: 'synthetic-client',
    OCS_SECRET_REF_DATABASE_PASSWORD: 'synthetic/database/password',
    OCS_SECRET_REF_OIDC_COOKIE_KEY_RING: 'synthetic/oidc/cookie-keyring',
    OCS_SECRET_REF_RATE_LIMIT_HMAC_KEY_RING: 'synthetic/rate-limit/keyring',
    OCS_SECRET_REF_CURSOR_SIGNING_KEY_RING: 'synthetic/cursor/keyring',
    OCS_SECRET_REF_CONTACT_CHALLENGE_KEY_RING: 'synthetic/contact/keyring',
    OCS_SECRET_REF_PORTAL_DELIVERY_ENCRYPTION_KEY_RING: 'synthetic/portal/encryption-keyring',
    OCS_DOCUMENT_ROOT: '/tmp/ocs-production-bundle-runtime-documents',
    [PRODUCTION_RUNTIME_COMPOSITION_SELECTOR]: 'bundle-runtime-probe',
    PORT: '8080',
    HOST: '0.0.0.0',
  };
}

export async function verifyProductionBundleRuntime(bundleDirectory) {
  if (typeof bundleDirectory !== 'string' || !path.isAbsolute(bundleDirectory)) invalid();
  const bundle = path.resolve(bundleDirectory);
  const releaseRoot = path.join(workspaceRoot, '.local-release');
  if (path.dirname(bundle) !== releaseRoot || !/^ocs-[a-f0-9]{20}$/.test(path.basename(bundle))) invalid();
  const rootInfo = await lstat(releaseRoot).catch(() => null);
  if (!rootInfo?.isDirectory() || rootInfo.isSymbolicLink()) invalid();
  const bundleInfo = await lstat(bundle).catch(() => null);
  if (!bundleInfo?.isDirectory() || bundleInfo.isSymbolicLink()) invalid();
  const manifestPath = path.join(bundle, 'bundle-manifest.json');
  const manifestInfo = await lstat(manifestPath).catch(() => null);
  if (!manifestInfo?.isFile() || manifestInfo.isSymbolicLink()) invalid();
  const manifestBytes = await readFile(manifestPath);
  const manifest = JSON.parse(manifestBytes);
  assertReleaseBundleManifest(manifest, path.basename(bundle).slice(4));
  await verifyReleaseBundleContents(bundle, manifest);

  const temporaryRoot = await mkdtemp(path.join(os.tmpdir(), 'ocs-production-bundle-runtime-'));
  try {
    for (const item of manifest.files) {
      if (!item || typeof item.path !== 'string' || item.path.startsWith('/')
        || item.path.split('/').some((part) => part === '..' || part === '.')) invalid();
      const source = path.join(bundle, item.path);
      const info = await lstat(source);
      if (!info.isFile() || info.isSymbolicLink()) invalid();
      const bytes = await readFile(source);
      if (bytes.length !== item.size || createHash('sha256').update(bytes).digest('hex') !== item.sha256) invalid();
      const target = path.join(temporaryRoot, item.path);
      await mkdir(path.dirname(target), { recursive: true });
      await writeFile(target, bytes, { flag: 'wx' });
    }
    await writeFile(path.join(temporaryRoot, 'bundle-manifest.json'), manifestBytes, { flag: 'wx' });

    const install = spawnSync('npm', ['ci', '--offline', '--omit=dev', '--ignore-scripts', '--no-audit', '--no-fund'], {
      cwd: temporaryRoot,
      env: { ...process.env, npm_config_offline: 'true', npm_config_ignore_scripts: 'true', npm_config_audit: 'false', npm_config_fund: 'false' },
      encoding: 'utf8',
      timeout: 120_000,
      maxBuffer: 4 * 1024 * 1024,
    });
    if (install.error || install.status !== 0) {
      throw new Error('Offline production dependency installation failed; bundle was not modified.');
    }

    // Import the API candidate separately: the intentionally empty registry
    // cannot prove its dependency closure by rejecting the launcher alone.
    const candidate = spawnSync(process.execPath, ['--input-type=module', '--eval', `
      import assert from 'node:assert/strict';
      import net from 'node:net';
      import dns from 'node:dns';
      import dgram from 'node:dgram';
      import { syncBuiltinESMExports } from 'node:module';
      let connections = 0;
      const deny = () => { connections++; throw new Error('API candidate attempted a connection.'); };
      net.Socket.prototype.connect = deny;
      dgram.Socket.prototype.connect = deny;
      dgram.Socket.prototype.send = deny;
      for (const name of ['lookup', 'lookupService', 'resolve', 'resolveAny', 'resolve4', 'resolve6', 'resolveCname', 'resolveMx', 'resolveNaptr', 'resolveNs', 'resolvePtr', 'resolveSoa', 'resolveSrv', 'resolveTxt', 'reverse']) {
        if (typeof dns[name] === 'function') dns[name] = deny;
        if (typeof dns.promises[name] === 'function') dns.promises[name] = deny;
        if (typeof dns.Resolver.prototype[name] === 'function') dns.Resolver.prototype[name] = deny;
        if (typeof dns.promises.Resolver.prototype[name] === 'function') dns.promises.Resolver.prototype[name] = deny;
      }
      globalThis.fetch = deny;
      syncBuiltinESMExports();
      const { prepareProductionRuntime } = await import('./server/prepare-production-runtime.js');
      const { buildApp, buildProductionApp } = await import('./server/app.js');
      assert.equal(typeof prepareProductionRuntime, 'function');
      assert.throws(() => buildApp(), /restricted to OCS_RUNTIME=local-development/);
      assert.throws(() => buildProductionApp(), /requires production configuration/);
      assert.throws(() => buildProductionApp({ config: { runtime: 'production' } }), /required configuration and database gates/);
      await assert.rejects(prepareProductionRuntime({ env: { OCS_RUNTIME: 'local-development' } }), /requires OCS_RUNTIME=production/);
      assert.equal(connections, 0);
      process.stdout.write('API candidate import and unverified construction refusal PASS.');
    `], {
      cwd: temporaryRoot,
      env: productionProbeEnvironment(),
      encoding: 'utf8',
      timeout: 10_000,
      maxBuffer: 1024 * 1024,
    });
    assert.equal(candidate.status, 0, 'the packaged API candidate must import offline and reject unverified construction');
    assert.equal(candidate.stderr, '');
    assert.equal(candidate.stdout, 'API candidate import and unverified construction refusal PASS.');

    const startup = spawnSync(process.execPath, ['server/production-server.js'], {
      cwd: temporaryRoot,
      env: productionProbeEnvironment(),
      encoding: 'utf8',
      timeout: 10_000,
      maxBuffer: 1024 * 1024,
    });
    assert.equal(startup.status, 1, 'production API must refuse startup when its static composition registry is empty');
    assert.match(startup.stderr, /OCS production API did not start\. Verify approved runtime configuration and static composition; values are not printed\./);
    assert.doesNotMatch(startup.stdout + startup.stderr, /listening on|ECONNREFUSED|ENOTFOUND|fetch failed/i);
    assert.doesNotMatch(startup.stdout + startup.stderr, /database\.example\.invalid|identity\.example\.invalid|synthetic\/database/);
    const workerCandidates = await verifyReleaseWorkerCandidates(temporaryRoot);
    assert.deepEqual(await readFile(path.join(bundle, 'bundle-manifest.json')), manifestBytes, 'installation and startup happen only in the temporary copy');
    return Object.freeze({
      bundleId: manifest.bundleId,
      installedProductionDependencies: true,
      apiCandidateImportedWithoutConnections: true,
      apiCandidateRejectedUnverifiedConstruction: true,
      productionEntrypointRejectedEmptyComposition: true,
      workerCandidates,
      networkConnectionsAttempted: false,
      originalBundleModified: false,
    });
  } finally {
    await rm(temporaryRoot, { recursive: true, force: true });
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  try {
    const result = await verifyProductionBundleRuntime(process.argv[2]);
    process.stdout.write(`Bundle ${result.bundleId}: offline production install PASS; empty composition refused before listen.\n`);
  } catch {
    process.stderr.write('Release bundle runtime verification failed; the bundle was not deployed and diagnostics were withheld.\n');
    process.exitCode = 1;
  }
}
