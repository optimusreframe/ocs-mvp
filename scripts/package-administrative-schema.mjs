import { createHash } from 'node:crypto';
import { lstat, mkdir, mkdtemp, readFile, readdir, rename, rm, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { calculateReleaseBundleId } from './release-bundle-integrity.mjs';

export const ADMINISTRATIVE_MODULE_PATHS = Object.freeze([
  'server/control-plane/migrate-control-plane.js',
  'server/db/administrative-ledger-inspection.js',
  'server/db/administrative-schema.js',
  'server/db/historical-role-inspection.js',
  'server/db/migration-checksum.js',
  'server/db/migration-global-roles.js',
  'server/db/migration-ledger-comparison.js',
  'server/db/migration-runner.js',
]);
const schemas = Object.freeze({ tenant: 'server/db/migrations', 'control-plane': 'server/control-plane/migrations' });
const readiness = Object.freeze({ status: 'blocked', externalConnectionsAttempted: false, checks: Object.freeze({ passed: 0, blocked: 1, not_verified: 0 }) });
const entrypoint = 'server/db/administrative-schema.js';
const manifestName = 'admin-schema-manifest.json';
const defaultRoot = fileURLToPath(new URL('../', import.meta.url));
const builtins = new Set(['node:crypto', 'node:fs/promises', 'node:path', 'node:url']);
const sha = bytes => createHash('sha256').update(bytes).digest('hex');
const invalid = () => { throw new Error('Administrative schema artifact failed integrity or inventory validation.'); };
const keys = (value, expected) => value && typeof value === 'object' && !Array.isArray(value)
  && Object.keys(value).length === expected.length && Object.keys(value).every(key => expected.includes(key));
const sqlPath = value => Object.values(schemas).some(root => value.startsWith(`${root}/`) && /^\d{3}_[a-z0-9_]+\.sql$/.test(value.slice(root.length + 1)));
const allowed = value => ADMINISTRATIVE_MODULE_PATHS.includes(value) || value === 'package.json' || sqlPath(value);

async function regular(root, relative, directory = false) {
  const rootInfo = await lstat(root);
  if (rootInfo.isSymbolicLink() || !rootInfo.isDirectory()) invalid();
  const parts = relative.split('/');
  if (parts.some(part => !part || part === '.' || part === '..' || /[\\:\u0000-\u001f]/.test(part))) invalid();
  let current = root;
  for (let index = 0; index < parts.length; index++) {
    current = path.join(current, parts[index]);
    const info = await lstat(current);
    if (info.isSymbolicLink() || (index < parts.length - 1 || directory ? !info.isDirectory() : !info.isFile())) invalid();
  }
  return current;
}

function checkImports(files) {
  for (const name of ADMINISTRATIVE_MODULE_PATHS) {
    const source = files.get(name)?.toString('utf8');
    if (!source || /\brequire\s*\(|\bimport\s*\((?!\s*['"])/.test(source)) invalid();
    for (const match of source.matchAll(/\b(?:from\s*|import\s*(?:\(\s*)?)(['"])([^'"]+)\1/g)) {
      const specifier = match[2];
      if (builtins.has(specifier)) continue;
      if (!specifier.startsWith('.') || !ADMINISTRATIVE_MODULE_PATHS.includes(path.posix.normalize(path.posix.join(path.posix.dirname(name), specifier)))) invalid();
    }
  }
}

function assertManifest(manifest, expectedId) {
  if (!/^[a-f0-9]{20}$/.test(expectedId ?? '')
    || !keys(manifest, ['format','bundleId','packageVersion','deploymentStatus','productionExecutionApproved','connectionDiscovery','entrypoint','schemas','files'])
    || manifest.format !== 'ocs-local-administrative-schema-v1' || manifest.bundleId !== expectedId
    || manifest.deploymentStatus !== 'not_deployable' || manifest.productionExecutionApproved !== false
    || manifest.connectionDiscovery !== false || manifest.entrypoint !== entrypoint
    || !keys(manifest.schemas, Object.keys(schemas)) || !Array.isArray(manifest.files)
    || calculateReleaseBundleId(manifest.files, readiness) !== expectedId) invalid();
  const paths = manifest.files.map(file => file.path);
  if (paths.some(value => !allowed(value)) || !['package.json', ...ADMINISTRATIVE_MODULE_PATHS].every(value => paths.includes(value))) invalid();
  for (const [name, directory] of Object.entries(schemas)) {
    const item = manifest.schemas[name];
    if (!keys(item, ['directory','migrations']) || item.directory !== directory || !Number.isInteger(item.migrations) || item.migrations < 1
      || paths.filter(value => value.startsWith(`${directory}/`)).length !== item.migrations) invalid();
  }
}

/** Requires an expected content ID obtained independently of the candidate directory. */
export async function verifyAdministrativeSchemaArtifact({ directory, expectedId } = {}) {
  const manifest = JSON.parse(await readFile(await regular(directory, manifestName), 'utf8'));
  assertManifest(manifest, expectedId);
  const remaining = new Map(manifest.files.map(file => [file.path, file]));
  remaining.set(manifestName, null);
  const directories = new Set();
  for (const file of manifest.files) for (let parent = path.posix.dirname(file.path); parent !== '.'; parent = path.posix.dirname(parent)) directories.add(parent);
  const bytes = new Map();
  async function walk(current, prefix = '') {
    for (const item of await readdir(current, { withFileTypes: true })) {
      const relative = prefix ? `${prefix}/${item.name}` : item.name;
      if (item.isSymbolicLink()) invalid();
      if (item.isDirectory()) { if (!directories.has(relative)) invalid(); await walk(path.join(current, item.name), relative); }
      else if (item.isFile()) {
        if (!remaining.has(relative)) invalid();
        const expected = remaining.get(relative);
        if (expected) {
          const content = await readFile(await regular(directory, relative));
          if (content.length !== expected.size || sha(content) !== expected.sha256) invalid();
          bytes.set(relative, content);
        }
        remaining.delete(relative);
      } else invalid();
    }
  }
  await walk(directory);
  if (remaining.size) invalid();
  checkImports(bytes);
  const pkg = JSON.parse(bytes.get('package.json').toString('utf8'));
  if (!keys(pkg, ['name','private','version','type','exports']) || pkg.name !== 'ocs-administrative-schema-candidate' || pkg.private !== true
    || pkg.version !== manifest.packageVersion || pkg.type !== 'module' || !keys(pkg.exports, ['.']) || pkg.exports['.'] !== `./${entrypoint}`) invalid();
  return Object.freeze({ status: 'PASS', bundleId: manifest.bundleId, files: manifest.files.length, schemas: manifest.schemas, productionExecutionApproved: false });
}

/** Offline build only: copies a closed source set without importing or executing it. */
export async function createAdministrativeSchemaArtifact({ workspaceRoot = defaultRoot } = {}) {
  const root = path.resolve(workspaceRoot);
  const sourcePackage = JSON.parse(await readFile(await regular(root, 'package.json'), 'utf8'));
  if (typeof sourcePackage.version !== 'string' || !/^\d+\.\d+\.\d+(?:[-+][a-zA-Z0-9.-]+)?$/.test(sourcePackage.version)) invalid();
  const contents = new Map();
  for (const name of ADMINISTRATIVE_MODULE_PATHS) contents.set(name, await readFile(await regular(root, name)));
  const descriptions = {};
  for (const [name, directory] of Object.entries(schemas)) {
    await regular(root, directory, true);
    const names = (await readdir(path.join(root, directory))).filter(file => file.endsWith('.sql')).sort();
    if (!names.length || names.some(file => !/^\d{3}_[a-z0-9_]+\.sql$/.test(file))) invalid();
    for (const file of names) { const relative = `${directory}/${file}`; contents.set(relative, await readFile(await regular(root, relative))); }
    descriptions[name] = { directory, migrations: names.length };
  }
  checkImports(contents);
  contents.set('package.json', Buffer.from(JSON.stringify({ name: 'ocs-administrative-schema-candidate', private: true, version: sourcePackage.version, type: 'module', exports: { '.': `./${entrypoint}` } }, null, 2) + '\n'));
  const files = [...contents].sort(([a], [b]) => a.localeCompare(b, 'en')).map(([name, bytes]) => ({ path: name, size: bytes.length, sha256: sha(bytes) }));
  // The existing release content-ID primitive also rejects unsafe paths and duplicates.
  files.sort((a, b) => a.path < b.path ? -1 : a.path > b.path ? 1 : 0);
  const bundleId = calculateReleaseBundleId(files, readiness);
  const manifest = { format: 'ocs-local-administrative-schema-v1', bundleId, packageVersion: sourcePackage.version, deploymentStatus: 'not_deployable', productionExecutionApproved: false, connectionDiscovery: false, entrypoint, schemas: descriptions, files };
  const output = path.join(root, '.local-release');
  await mkdir(output, { recursive: true });
  await regular(root, '.local-release', true);
  const destination = path.join(output, `admin-schema-${bundleId}`);
  let exists = false;
  try { await lstat(destination); exists = true; }
  catch (error) { if (error.code !== 'ENOENT') throw error; }
  if (exists) {
    const verified = await verifyAdministrativeSchemaArtifact({ directory: destination, expectedId: bundleId });
    return { directory: destination, manifest, verified, reused: true };
  }
  let staging = await mkdtemp(path.join(output, '.admin-schema-stage-'));
  try {
    for (const [name, bytes] of contents) { const target = path.join(staging, name); await mkdir(path.dirname(target), { recursive: true }); await writeFile(target, bytes, { flag: 'wx', mode: 0o600 }); }
    await writeFile(path.join(staging, manifestName), JSON.stringify(manifest, null, 2) + '\n', { flag: 'wx', mode: 0o600 });
    await verifyAdministrativeSchemaArtifact({ directory: staging, expectedId: bundleId });
    try { await rename(staging, destination); staging = null; }
    catch (error) { if (!['EEXIST','ENOTEMPTY'].includes(error.code)) throw error; }
    const verified = await verifyAdministrativeSchemaArtifact({ directory: destination, expectedId: bundleId });
    return { directory: destination, manifest, verified, reused: staging !== null };
  } finally { if (staging) await rm(staging, { recursive: true, force: true }); }
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  const result = await createAdministrativeSchemaArtifact();
  process.stdout.write(`Local administrative schema ${result.manifest.bundleId}: ${result.verified.files} files; candidate only, no connections or migrations executed.\n`);
}
