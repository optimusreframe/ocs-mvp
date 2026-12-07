import { calculateReleaseBundleId, verifyReleaseBundleContents as verifyExistingBundle } from './release-bundle-integrity.mjs';
import { RELEASE_WORKER_MODULE_PATHS } from './release-worker-candidates.mjs';
import { RELEASE_RUNTIME_COMPONENT_MODULE_PATHS } from './release-runtime-components.mjs';
import { createHash } from 'node:crypto';
import { copyFile, lstat, mkdir, mkdtemp, readFile, readdir, rename, rm, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { collectProductionReleaseReadiness } from '../server/production-release-readiness.js';
import { productionRuntimeRegistry } from '../server/production-runtime-static-registry.js';
import {
  assertProductionCompositionRegistered,
  parseProductionCompositionSelection,
} from '../server/production-runtime-registry.js';
import { PRODUCTION_RUNTIME_COMPOSITION_SELECTOR } from '../server/production-runtime-environment.js';

const scriptPath = fileURLToPath(import.meta.url);
const defaultWorkspaceRoot = path.resolve(path.dirname(scriptPath), '..');
const staticFileExtensions = new Set(['.html', '.css', '.js', '.mjs', '.json', '.svg', '.png', '.jpg', '.jpeg', '.webp', '.woff', '.woff2', '.ico', '.txt', '.webmanifest']);
const forbiddenPathParts = new Set(['.git', 'node_modules', 'test', 'tests', '__tests__']);
const forbiddenFile = /(?:^|\/)(?:\.env[^/]*|[^/]*\.(?:md|pem|p12|pfx|key|crt|cer))$/i;
const relativeImportPattern = /\b(?:from\s*|import\s*(?:\(\s*)?)(['"])(\.[^'"]+)\1/g;

function sha256(bytes) {
  return createHash('sha256').update(bytes).digest('hex');
}

function isWithin(root, candidate) {
  const relative = path.relative(root, candidate);
  return relative !== '' && relative !== '..' && !relative.startsWith(`..${path.sep}`) && !path.isAbsolute(relative);
}

function assertPackablePath(relativePath) {
  const normalized = relativePath.split(path.sep).join('/');
  if (normalized.split('/').some((part) => forbiddenPathParts.has(part))
    || forbiddenFile.test(normalized)
    || normalized.endsWith('.test.js')
    || normalized.endsWith('.spec.js')) {
    throw new Error(`Release bundle refused a forbidden source path: ${normalized}`);
  }
}

async function resolveLocalImport(fromFile, specifier) {
  const unresolved = path.resolve(path.dirname(fromFile), specifier);
  const candidates = [unresolved, `${unresolved}.js`, `${unresolved}.mjs`, `${unresolved}.json`, path.join(unresolved, 'index.js')];
  for (const candidate of candidates) {
    try {
      const info = await lstat(candidate);
      if (info.isFile()) return candidate;
    } catch {}
  }
  throw new Error(`Release bundle found an unresolved local import in ${path.basename(fromFile)}.`);
}

async function collectRuntimeGraph({ workspaceRoot, entrypoint }) {
  const visited = new Set();
  const queue = [entrypoint];
  while (queue.length) {
    const file = queue.pop();
    if (visited.has(file)) continue;
    if (!isWithin(workspaceRoot, file)) throw new Error('Release bundle import escaped the workspace.');
    for (let directory = path.dirname(file); isWithin(workspaceRoot, directory); directory = path.dirname(directory)) {
      if ((await lstat(directory)).isSymbolicLink()) throw new Error('Release bundle import traversed a symbolic link.');
    }
    const info = await lstat(file);
    if (!info.isFile() || info.isSymbolicLink()) throw new Error('Release bundle source must be a regular file.');
    const relativePath = path.relative(workspaceRoot, file);
    assertPackablePath(relativePath);
    visited.add(file);
    if (!/\.(?:js|mjs|cjs)$/.test(file)) continue;
    const source = await readFile(file, 'utf8');
    for (const match of source.matchAll(relativeImportPattern)) {
      queue.push(await resolveLocalImport(file, match[2]));
    }
  }
  return visited;
}

async function collectTree(root, { filter = () => true } = {}) {
  const rootInfo = await lstat(root);
  if (!rootInfo.isDirectory() || rootInfo.isSymbolicLink()) throw new Error('Release bundle tree must be a regular directory.');
  const found = [];
  async function walk(directory) {
    for (const entry of await readdir(directory, { withFileTypes: true })) {
      const absolute = path.join(directory, entry.name);
      const relative = path.relative(root, absolute);
      if (entry.isSymbolicLink()) throw new Error(`Release bundle refuses symbolic links: ${relative}`);
      if (entry.isDirectory()) await walk(absolute);
      else if (entry.isFile() && filter(relative)) {
        assertPackablePath(relative);
        found.push(absolute);
      }
    }
  }
  await walk(root);
  return found;
}

async function probeProductionComposition() {
  const selection = parseProductionCompositionSelection({
    OCS_RUNTIME: 'production',
    [PRODUCTION_RUNTIME_COMPOSITION_SELECTOR]: 'release-bundle-probe',
  });
  try {
    assertProductionCompositionRegistered({ selection, registry: productionRuntimeRegistry });
    return true;
  } catch {
    return false;
  }
}

function readinessCounts(report) {
  return report.checks.reduce((counts, check) => {
    counts[check.status] += 1;
    return counts;
  }, { passed: 0, blocked: 0, not_verified: 0 });
}


export async function createProductionBundle({ workspaceRoot = defaultWorkspaceRoot, frontend = 'mixed' } = {}) {
  const root = path.resolve(workspaceRoot);
  const outputRoot = path.join(root, '.local-release');
  if (!['mixed', 'staff'].includes(frontend)) throw new Error('Unknown frontend profile.');
  const distRoot = path.join(root, frontend === 'staff' ? 'dist-staff' : 'dist');
  function packagedPath(file) {
    return (isWithin(distRoot, file)
      ? path.join('dist', path.relative(distRoot, file))
      : path.relative(root, file)).split(path.sep).join('/');
  }
  const entrypoint = path.join(root, 'server/production-server.js');
  for (const required of [path.join(root, 'package.json'), path.join(root, 'package-lock.json'), path.join(distRoot, 'index.html'), entrypoint]) {
    try {
      const info = await lstat(required);
      if (!info.isFile() || info.isSymbolicLink()) throw new Error();
    } catch {
      throw new Error(`Release bundle prerequisite is missing: ${path.relative(root, required)}.`);
    }
  }

  if (frontend === 'staff') {
    const explicit = path.join(distRoot, 'staff.html');
    const info = await lstat(explicit);
    if (!info.isFile() || info.isSymbolicLink() || !(await readFile(explicit)).equals(await readFile(path.join(distRoot, 'index.html')))) {
      throw new Error('The Staff root and explicit entry must be identical regular documents.');
    }
  }

  // The empty production registry intentionally cannot reach the API factory.
  // Package its reviewed construction graph without registering or invoking it.
  const runtimeFiles = await collectRuntimeGraph({ workspaceRoot: root, entrypoint });
  for (const file of await collectRuntimeGraph({
    workspaceRoot: root, entrypoint: path.join(root, 'server/prepare-production-runtime.js'),
  })) runtimeFiles.add(file);
  for (const candidate of [...RELEASE_WORKER_MODULE_PATHS, ...RELEASE_RUNTIME_COMPONENT_MODULE_PATHS]) {
    for (const file of await collectRuntimeGraph({ workspaceRoot: root, entrypoint: path.join(root, candidate) })) runtimeFiles.add(file);
  }
  const files = new Set(runtimeFiles);
  files.add(path.join(root, 'package.json'));
  files.add(path.join(root, 'package-lock.json'));
  for (const migrationRoot of ['server/db/migrations', 'server/control-plane/migrations']) {
    const absoluteRoot = path.join(root, migrationRoot);
    for (const file of await collectTree(absoluteRoot, { filter: (relative) => relative.endsWith('.sql') })) files.add(file);
  }
  for (const file of await collectTree(distRoot, { filter: (relative) => staticFileExtensions.has(path.extname(relative).toLowerCase()) })) files.add(file);

  const orderedFiles = [...files].sort((a, b) => {
    const left = packagedPath(a);
    const right = packagedPath(b);
    return left < right ? -1 : left > right ? 1 : 0;
  });
  const inventory = [];
  for (const file of orderedFiles) {
    const relativePath = packagedPath(file);
    assertPackablePath(relativePath);
    const bytes = await readFile(file);
    inventory.push({ path: relativePath, size: bytes.length, sha256: sha256(bytes) });
  }
  const compositionRegistered = await probeProductionComposition();
  const readiness = collectProductionReleaseReadiness({ env: {} });
  const readinessSnapshot = Object.freeze({
    status: readiness.status,
    externalConnectionsAttempted: readiness.externalConnectionsAttempted,
    checks: Object.freeze(readinessCounts(readiness)),
  });
  // The stored manifest includes readiness metadata, so it must contribute to
  // the content address alongside copied file bytes.
  const bundleId = calculateReleaseBundleId(inventory, readinessSnapshot);
  const manifest = Object.freeze({
    format: 'ocs-local-release-bundle-v1',
    bundleId,
    packageVersion: JSON.parse(await readFile(path.join(root, 'package.json'), 'utf8')).version,
    deploymentStatus: 'not_deployable',
    deploymentBlockers: Object.freeze([
      ...(compositionRegistered ? [] : ['production_static_composition_not_registered']),
      'production_release_readiness_not_passed',
    ]),
    productionCompositionRegistered: compositionRegistered,
    readiness: readinessSnapshot,
    files: Object.freeze(inventory),
  });

  await mkdir(outputRoot, { recursive: true });
  const outputInfo = await lstat(outputRoot);
  if (!outputInfo.isDirectory() || outputInfo.isSymbolicLink()) throw new Error('Release bundle output must be a regular directory.');
  const destination = path.join(outputRoot, `ocs-${bundleId}`);
  let destinationExists = false;
  try {
    await lstat(destination);
    destinationExists = true;
  } catch (error) {
    if (error?.code !== 'ENOENT') throw error;
  }
  if (destinationExists) {
    await verifyExistingBundle(destination, manifest);
    return Object.freeze({ directory: destination, manifest, reused: true });
  }

  const staging = await mkdtemp(path.join(outputRoot, '.staging-'));
  try {
    for (const file of orderedFiles) {
      const relativePath = packagedPath(file);
      const destinationFile = path.join(staging, relativePath);
      await mkdir(path.dirname(destinationFile), { recursive: true });
      await copyFile(file, destinationFile);
    }
    await writeFile(path.join(staging, 'bundle-manifest.json'), `${JSON.stringify(manifest, null, 2)}\n`, { flag: 'wx' });
    await verifyExistingBundle(staging, manifest);
    await rename(staging, destination);
  } catch (error) {
    await rm(staging, { recursive: true, force: true }).catch(() => {});
    throw error;
  }
  return Object.freeze({ directory: destination, manifest, reused: false });
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  try {
    const args = process.argv.slice(2);
    if (args.length && !(args.length === 1 && args[0] === '--staff')) throw new Error('Unknown packaging option.');
    const result = await createProductionBundle({ frontend: args.length ? 'staff' : 'mixed' });
    process.stdout.write(`Local release bundle ${result.manifest.bundleId}; files=${result.manifest.files.length}; deployment=${result.manifest.deploymentStatus}; composition=${result.manifest.productionCompositionRegistered ? 'registered' : 'empty'}\n`);
  } catch {
    process.stderr.write('Local release bundle was not created. Check build outputs and source inventory; no values were printed.\n');
    process.exitCode = 1;
  }
}
