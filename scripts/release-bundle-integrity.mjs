import { createHash } from 'node:crypto';
import { lstat, readFile, readdir } from 'node:fs/promises';
import path from 'node:path';
import { RELEASE_WORKER_MODULE_PATHS } from './release-worker-candidates.mjs';
import { RELEASE_RUNTIME_COMPONENT_MODULE_PATHS } from './release-runtime-components.mjs';
const keys = (value, expected) => value && typeof value === 'object' && !Array.isArray(value)
  && Object.keys(value).length === expected.length && Object.keys(value).every(key => expected.includes(key));
const invalid = () => { throw new Error('Release bundle manifest is invalid.'); };
const forbiddenParts = new Set(['.git', 'node_modules', 'test', 'tests', '__tests__', 'tasks', 'airtable']);
function canonicalInputs(files, readiness) {
  if (!Array.isArray(files) || !files.length
    || !keys(readiness, ['status', 'externalConnectionsAttempted', 'checks'])
    || readiness.status !== 'blocked' || readiness.externalConnectionsAttempted !== false
    || !keys(readiness.checks, ['passed', 'blocked', 'not_verified'])
    || !Object.values(readiness.checks).every(n => Number.isSafeInteger(n) && n >= 0)
    || readiness.checks.blocked + readiness.checks.not_verified < 1) invalid();
  let previous = '';
  const canonicalFiles = files.map(file => {
    if (!keys(file, ['path', 'size', 'sha256']) || typeof file.path !== 'string'
      || !file.path || file.path === 'bundle-manifest.json' || /[\\:\u0000-\u001f\u007f]/.test(file.path)
      || file.path.split('/').some(part => !part || part === '.' || part === '..' || forbiddenParts.has(part.toLowerCase()) || /^(?:AUDITORIA_LOCAL(?:_|$)|AUDIT_PACKET)/i.test(part))
      || /(?:^|\/)(?:\.env[^/]*|[^/]*\.(?:md|pem|p12|pfx|key|crt|cer|test\.js|spec\.js))$/i.test(file.path)
      || file.path <= previous || !Number.isSafeInteger(file.size) || file.size < 0
      || typeof file.sha256 !== 'string' || !/^[a-f0-9]{64}$/.test(file.sha256)) invalid();
    previous = file.path;
    return { path: file.path, size: file.size, sha256: file.sha256 };
  });
  return { files: canonicalFiles, readiness: {
    status: readiness.status, externalConnectionsAttempted: readiness.externalConnectionsAttempted,
    checks: { passed: readiness.checks.passed, blocked: readiness.checks.blocked, not_verified: readiness.checks.not_verified },
  } };
}
export function calculateReleaseBundleId(files, readiness) {
  return createHash('sha256').update(JSON.stringify(canonicalInputs(files, readiness))).digest('hex').slice(0, 20);
}
export function assertReleaseBundleManifest(manifest, expectedId) {
  if (!keys(manifest, ['format', 'bundleId', 'packageVersion', 'deploymentStatus', 'deploymentBlockers', 'productionCompositionRegistered', 'readiness', 'files'])
    || manifest.format !== 'ocs-local-release-bundle-v1'
    || typeof manifest.bundleId !== 'string' || !/^[a-f0-9]{20}$/.test(manifest.bundleId)
    || manifest.bundleId !== expectedId || manifest.deploymentStatus !== 'not_deployable'
    || manifest.productionCompositionRegistered !== false
    || typeof manifest.packageVersion !== 'string' || !manifest.packageVersion.trim() || manifest.packageVersion.length > 128
    || !Array.isArray(manifest.deploymentBlockers) || manifest.deploymentBlockers.length !== 2
    || manifest.deploymentBlockers[0] !== 'production_static_composition_not_registered'
    || manifest.deploymentBlockers[1] !== 'production_release_readiness_not_passed'
    || calculateReleaseBundleId(manifest.files, manifest.readiness) !== manifest.bundleId) invalid();
  const paths = new Set(manifest.files.map(file => file.path));
  for (const required of ['package.json', 'package-lock.json', 'dist/index.html', 'server/production-server.js', 'server/prepare-production-runtime.js', 'server/app.js', ...RELEASE_WORKER_MODULE_PATHS, ...RELEASE_RUNTIME_COMPONENT_MODULE_PATHS]) {
    if (!paths.has(required)) invalid();
  }
}

export async function verifyReleaseBundleContents(directory, manifest) {
  const invalid = () => { throw new Error('Existing release bundle failed content or inventory verification.'); };
  try {
    const root = await lstat(directory);
    const manifestPath = path.join(directory, 'bundle-manifest.json');
    const manifestInfo = await lstat(manifestPath);
    if (!root.isDirectory() || root.isSymbolicLink() || !manifestInfo.isFile() || manifestInfo.isSymbolicLink()) invalid();
    const existing = JSON.parse(await readFile(manifestPath, 'utf8'));
    if (JSON.stringify(existing) !== JSON.stringify(manifest)) invalid();
    const remaining = new Map(manifest.files.map(file => [file.path, file]));
    remaining.set('bundle-manifest.json', null);
    const directories = new Set();
    for (const file of manifest.files) {
      for (let parent = path.posix.dirname(file.path); parent !== '.'; parent = path.posix.dirname(parent)) directories.add(parent);
    }
    async function walk(current, prefix = '') {
      for (const entry of await readdir(current, { withFileTypes: true })) {
        const relative = prefix ? `${prefix}/${entry.name}` : entry.name;
        const absolute = path.join(current, entry.name);
        if (entry.isSymbolicLink()) invalid();
        if (entry.isDirectory()) {
          if (!directories.has(relative)) invalid();
          await walk(absolute, relative);
        } else if (entry.isFile()) {
          if (!remaining.has(relative)) invalid();
          const expected = remaining.get(relative);
          if (expected) {
            const bytes = await readFile(absolute);
            if (bytes.length !== expected.size || createHash('sha256').update(bytes).digest('hex') !== expected.sha256) invalid();
            if (relative === 'package.json' && JSON.parse(bytes.toString('utf8'))?.version !== manifest.packageVersion) invalid();
          }
          remaining.delete(relative);
        } else invalid();
      }
    }
    await walk(directory);
    if (remaining.size) invalid();
  } catch {
    invalid();
  }
}

