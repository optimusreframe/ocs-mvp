import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { lstat, mkdir, mkdtemp, readFile, rename, rm, symlink, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import childProcess from 'node:child_process';
import { syncBuiltinESMExports } from 'node:module';
import { pathToFileURL } from 'node:url';
import test from 'node:test';
import { createProductionBundle } from './package-production-bundle.mjs';
import { RELEASE_RUNTIME_COMPONENT_MODULE_PATHS } from './release-runtime-components.mjs';
import { assertReleaseBundleManifest, calculateReleaseBundleId, verifyReleaseBundleContents } from './release-bundle-integrity.mjs';
import { verifyProductionBundleRuntime } from './verify-production-bundle-runtime.mjs';
import { RELEASE_WORKER_CANDIDATES, RELEASE_WORKER_MODULE_PATHS, releaseWorkerProbeEnvironment } from './release-worker-candidates.mjs';
import { WORKER_PROBE_GUARD_SOURCE } from './verify-release-worker-candidates.mjs';
import { PRODUCTION_LEASED_PROCESS_KINDS } from '../server/production-process-catalog.js';
import { parseProductionWorkerConfig } from '../server/production-worker-runtime.js';
import { parseBackupWorkerRuntimeConfig } from '../server/db/backup-worker-runtime-config.js';

const workspaceRoot = path.resolve(new URL('..', import.meta.url).pathname);

test('local release bundle includes the unregistered API construction graph, is reproducible and explicitly non-deployable', async () => {
  const first = await createProductionBundle({ workspaceRoot });
  const second = await createProductionBundle({ workspaceRoot });

  assert.equal(second.directory, first.directory, 'identical inputs resolve to the same content-addressed directory');
  assert.equal(first.manifest.bundleId, second.manifest.bundleId);
  assert.equal(second.reused, true, 'a second build reuses the verified bundle without rewriting it');
  assert.equal(first.manifest.format, 'ocs-local-release-bundle-v1');
  assert.equal(first.manifest.deploymentStatus, 'not_deployable');
  assert.equal(first.manifest.productionCompositionRegistered, false);
  assert.ok(first.manifest.deploymentBlockers.includes('production_static_composition_not_registered'));
  assert.equal(first.manifest.readiness.externalConnectionsAttempted, false);
  assert.equal(first.manifest.readiness.status, 'blocked');
  assert.deepEqual(first.manifest.readiness.checks, { passed: 0, blocked: 40, not_verified: 7 });
  assert.equal(first.manifest.bundleId, createHash('sha256').update(JSON.stringify({
    files: first.manifest.files,
    readiness: first.manifest.readiness,
  })).digest('hex').slice(0, 20), 'bundle identity covers both files and manifest readiness metadata');

  const paths = first.manifest.files.map(({ path: relative }) => relative);
  assert.ok(paths.includes('dist/index.html'));
  assert.ok(paths.includes('server/production-server.js'));
  assert.ok(paths.includes('server/prepare-production-runtime.js'));
  assert.ok(paths.includes('server/app.js'));
  assert.ok(paths.includes('server/auth/oidc-auth-service.js'));
  assert.ok(paths.includes('packages/ocs-domain/src/index.js'));
  for (const candidate of RELEASE_WORKER_MODULE_PATHS) assert.ok(paths.includes(candidate), candidate);
  for (const candidate of RELEASE_RUNTIME_COMPONENT_MODULE_PATHS) assert.ok(paths.includes(candidate), candidate);
  assert.equal(RELEASE_WORKER_CANDIDATES.length, 14);
  assert.ok(!paths.includes('server/index.js'), 'local API launcher is not a production entrypoint');
  assert.ok(!paths.includes('server/db/seed.js'), 'synthetic fixture seeder is not executable release tooling');
  assert.ok(paths.includes('server/db/migrations/001_core.sql'));
  assert.ok(paths.includes('server/control-plane/migrations/001_tenant_deployment_registry.sql'));
  assert.ok(paths.includes('package.json'));
  assert.ok(paths.includes('package-lock.json'));
  assert.ok(paths.every((relative) => !/(^|\/)(?:test|tests|__tests__)(\/|$)/.test(relative)));
  assert.ok(paths.every((relative) => !/(?:^|\/)(?:\.env[^/]*|[^/]*\.(?:md|pem|p12|pfx|key|crt|cer))$/i.test(relative)));
  assert.ok(paths.every((relative) => !relative.startsWith('node_modules/')));

  for (const item of first.manifest.files) {
    const bytes = await readFile(path.join(first.directory, item.path));
    assert.equal(bytes.length, item.size, `${item.path} size matches its manifest`);
    assert.equal(createHash('sha256').update(bytes).digest('hex'), item.sha256, `${item.path} hash matches its manifest`);
  }

  const storedManifest = JSON.parse(await readFile(path.join(first.directory, 'bundle-manifest.json'), 'utf8'));
  assert.deepEqual(storedManifest, first.manifest);
});

async function graphFixture(t, source = "import './nested/api.js';") {
  const root = await mkdtemp(path.join(os.tmpdir(), 'ocs-bundle-graph-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  for (const directory of ['dist', 'server/nested', 'server/db/migrations', 'server/control-plane/migrations']) {
    await mkdir(path.join(root, directory), { recursive: true });
  }
  for (const [file, content] of Object.entries({
    'package.json': '{"name":"ocs-synthetic-bundle","version":"0.0.0","type":"module"}',
    'package-lock.json': '{}', 'dist/index.html': '<title>Synthetic</title>',
    'server/production-server.js': 'export const launcher = true;',
    'server/prepare-production-runtime.js': source,
    'server/nested/api.js': "export { boundary } from '../shared.js';",
    'server/shared.js': 'export const boundary = true;',
  })) await writeFile(path.join(root, file), content);
  for (const file of [...RELEASE_WORKER_MODULE_PATHS, ...RELEASE_RUNTIME_COMPONENT_MODULE_PATHS]) {
    await mkdir(path.dirname(path.join(root, file)), { recursive: true });
    await writeFile(path.join(root, file), 'export const syntheticCandidate = true;');
  }
  return root;
}

test('Staff package combines the server with only the selected frontend under dist/', async t => {
  const root = await graphFixture(t);
  await mkdir(path.join(root, 'dist-staff'));
  for (const name of ['index.html', 'staff.html']) {
    await writeFile(path.join(root, 'dist-staff', name), '<title>Staff</title>');
  }
  await writeFile(path.join(root, 'dist/demo-only.js'), 'throw Error()');
  const bundle = await createProductionBundle({ workspaceRoot: root, frontend: 'staff' });
  const paths = bundle.manifest.files.map(file => file.path);
  assert.ok(paths.includes('server/production-server.js'));
  assert.ok(paths.includes('dist/staff.html'));
  assert.ok(!paths.includes('dist/demo-only.js'));
  assert.equal(await readFile(path.join(bundle.directory, 'dist/index.html'), 'utf8'), '<title>Staff</title>');
  await assert.rejects(createProductionBundle({ workspaceRoot: root, frontend: '../unreviewed' }));
  await writeFile(path.join(root, 'dist-staff/index.html'), '<title>Different root</title>');
  await assert.rejects(createProductionBundle({ workspaceRoot: root, frontend: 'staff' }), /identical/);
  await rm(path.join(root, 'dist-staff/staff.html'));
  await assert.rejects(createProductionBundle({ workspaceRoot: root, frontend: 'staff' }), { code: 'ENOENT' });
});

function syntheticManifest() {
  const files = ['dist/index.html', 'package-lock.json', 'package.json', 'server/app.js', 'server/prepare-production-runtime.js', 'server/production-server.js', ...RELEASE_WORKER_MODULE_PATHS, ...RELEASE_RUNTIME_COMPONENT_MODULE_PATHS].sort()
    .map(path => ({ path, size: 0, sha256: createHash('sha256').update('').digest('hex') }));
  const readiness = { status: 'blocked', externalConnectionsAttempted: false, checks: { passed: 0, blocked: 40, not_verified: 7 } };
  return { format: 'ocs-local-release-bundle-v1', bundleId: calculateReleaseBundleId(files, readiness), packageVersion: '0.0.0',
    deploymentStatus: 'not_deployable', productionCompositionRegistered: false,
    deploymentBlockers: ['production_static_composition_not_registered', 'production_release_readiness_not_passed'], readiness, files };
}

test('canonical release identity preserves current v1 IDs across JSON property order without mutating inputs', () => {
  const m = syntheticManifest(), before = JSON.stringify(m);
  assert.doesNotThrow(() => assertReleaseBundleManifest(m, m.bundleId));
  assert.equal(m.bundleId, createHash('sha256').update(JSON.stringify({ files: m.files, readiness: m.readiness })).digest('hex').slice(0, 20));
  const reordered = { ...m, files: m.files.map(({ path, size, sha256 }) => ({ sha256, size, path })),
    readiness: { checks: { not_verified: 7, blocked: 40, passed: 0 }, externalConnectionsAttempted: false, status: 'blocked' } };
  assert.doesNotThrow(() => assertReleaseBundleManifest(reordered, m.bundleId));
  assert.equal(JSON.stringify(m), before);
});

for (const [name, change] of [
  ['wrong content ID', m => { m.bundleId = '0'.repeat(20); }],
  ['changed readiness without matching ID', m => { m.readiness.checks.blocked++; }],
  ['duplicate file', m => { m.files.splice(1, 0, m.files[0]); }],
  ['unsorted files', m => { m.files.reverse(); }],
  ['unsafe size', m => { m.files[0].size = Number.MAX_SAFE_INTEGER + 1; }],
  ['negative count', m => { m.readiness.checks.not_verified = -1; }],
  ['unexpected metadata', m => { m.extra = 'synthetic'; }],
  ['unexpected file metadata', m => { m.files[0].extra = true; }],
  ['missing blocker', m => { m.deploymentBlockers.pop(); }],
  ['production claim', m => { m.deploymentStatus = 'deployable'; }],
  ['registered composition claim', m => { m.productionCompositionRegistered = true; }],
  ['external connection claim', m => { m.readiness.externalConnectionsAttempted = true; }],
  ['missing candidate', m => { m.files = m.files.filter(f => f.path !== 'server/app.js'); m.bundleId = calculateReleaseBundleId(m.files, m.readiness); }],
  ['missing worker candidate', m => { m.files = m.files.filter(f => f.path !== RELEASE_WORKER_CANDIDATES[0].entrypoint); m.bundleId = calculateReleaseBundleId(m.files, m.readiness); }],
]) test(`runtime manifest rejects ${name}`, () => {
  const m = syntheticManifest(); change(m);
  assert.throws(() => assertReleaseBundleManifest(m, m.bundleId), /manifest is invalid/);
});

for (const file of ['../escape.js', '/absolute.js', 'server//api.js', 'server/./api.js', 'server/../api.js', 'server\\api.js', 'C:/api.js', 'server/api\u0000.js', 'bundle-manifest.json', 'tasks/report.json', 'server/api.test.js', 'server/secret.key', '.env.local', 'AIRTABLE/reference.json', 'AUDIT_PACKET_METADATA.json', 'AUDITORIA_LOCAL_2026-11-11/report.html']) {
  test(`runtime manifest rejects noncanonical or development path ${JSON.stringify(file)}`, () => {
    const m = syntheticManifest(); m.files[0].path = file; m.files.sort((a, b) => a.path < b.path ? -1 : 1);
    assert.throws(() => calculateReleaseBundleId(m.files, m.readiness), /manifest is invalid/);
  });
}

for (const mode of ['wrong identity', 'changed readiness', 'version mismatch', 'duplicate entry', 'extra document', 'file symlink', 'manifest symlink', 'parent symlink', 'missing payload']) {
  test(`standalone runtime verifier rejects ${mode} before invoking any process`, async t => {
    const m = syntheticManifest(), bytes = Buffer.from(`Synthetic verifier fixture ${Math.random()}`);
    const bodies = new Map(m.files.map(file => [file.path, file.path === 'package.json' ? Buffer.from('{"version":"0.0.0"}') : file === m.files[0] ? bytes : Buffer.alloc(0)]));
    for (const file of m.files) { const body = bodies.get(file.path); file.size = body.length; file.sha256 = createHash('sha256').update(body).digest('hex'); }
    m.bundleId = calculateReleaseBundleId(m.files, m.readiness);
    const directoryId = mode === 'wrong identity' ? '0'.repeat(20) : m.bundleId;
    const directory = path.join(workspaceRoot, '.local-release', 'ocs-' + directoryId);
    await mkdir(directory); // Cleanup is registered only after exclusive ownership.
    t.after(() => rm(directory, { recursive: true, force: true }));
    const outside = await mkdtemp(path.join(os.tmpdir(), 'ocs-runtime-fixture-'));
    t.after(() => rm(outside, { recursive: true, force: true }));
    for (const file of m.files) {
      const destination = path.join(directory, file.path);
      await mkdir(path.dirname(destination), { recursive: true });
      await writeFile(destination, bodies.get(file.path));
    }
    const manifest = path.join(directory, 'bundle-manifest.json');
    await writeFile(manifest, JSON.stringify(m));
    assertReleaseBundleManifest(m, m.bundleId);
    await verifyReleaseBundleContents(directory, m); // Positive control before the single fault.
    if (mode === 'wrong identity') m.bundleId = directoryId;
    if (mode === 'changed readiness') m.readiness.checks.not_verified++;
    if (mode === 'version mismatch') m.packageVersion = '9.9.9';
    if (mode === 'duplicate entry') m.files.push(m.files[0]);
    await writeFile(manifest, JSON.stringify(m));
    const payload = path.join(directory, 'server/app.js');
    if (mode === 'extra document') await writeFile(path.join(directory, 'internal-report.md'), 'Synthetic internal document');
    if (mode === 'missing payload') await rm(payload);
    if (mode === 'file symlink') { const target = path.join(outside, 'app.js'); await rename(payload, target); await symlink(target, payload); }
    if (mode === 'manifest symlink') { const target = path.join(outside, 'manifest.json'); await rename(manifest, target); await symlink(target, manifest); }
    if (mode === 'parent symlink') { const target = path.join(outside, 'server'); await rename(path.join(directory, 'server'), target); await symlink(target, path.join(directory, 'server')); }
    let calls = 0;
    const original = childProcess.spawnSync;
    childProcess.spawnSync = () => { calls++; throw new Error('Unexpected process invocation in invalid-input test.'); };
    syncBuiltinESMExports();
    try {
      await assert.rejects(verifyProductionBundleRuntime(directory), /manifest is invalid|Existing release bundle|Release runtime verifier requires/);
      assert.equal(calls, 0, 'invalid input must be rejected before npm or API code runs');
    } finally { childProcess.spawnSync = original; syncBuiltinESMExports(); }
  });
}

test('candidate API dependencies are packaged transitively even with a disconnected launcher', async t => {
  const root = await graphFixture(t);
  const { manifest } = await createProductionBundle({ workspaceRoot: root });
  const paths = manifest.files.map(file => file.path);
  assert.ok(paths.includes('server/nested/api.js'));
  assert.ok(paths.includes('server/shared.js'));
  assert.equal(manifest.productionCompositionRegistered, false);
  assert.equal(manifest.deploymentStatus, 'not_deployable');
});

test('an incomplete candidate API graph fails packaging rather than returning a launcher-only bundle', async t => {
  const root = await graphFixture(t, "import './missing-api.js';");
  await assert.rejects(createProductionBundle({ workspaceRoot: root }), /unresolved local import/);
});

test('candidate API graph rejects development documents and test code', async t => {
  for (const file of ['development.md', 'secret.key', 'module.test.js']) {
    const root = await graphFixture(t, `import './${file}';`);
    await writeFile(path.join(root, 'server', file), 'synthetic');
    await assert.rejects(createProductionBundle({ workspaceRoot: root }), /forbidden source path/);
  }
});

test('candidate API graph rejects symlinks and imports escaping the workspace', async t => {
  const root = await graphFixture(t, "import './linked.js';");
  await symlink(path.join(root, 'server/shared.js'), path.join(root, 'server/linked.js'));
  await assert.rejects(createProductionBundle({ workspaceRoot: root }), /unresolved local import/);
  // A real file outside the workspace proves the containment guard, not just
  // unresolved import rejection, and lives inside this test's own temp root.
  const outer = await graphFixture(t);
  await writeFile(path.join(outer, 'outside.js'), 'export const synthetic = true;');
  await writeFile(path.join(root, 'server/prepare-production-runtime.js'), `import '${path.relative(path.join(root, 'server'), path.join(outer, 'outside.js'))}';`);
  await assert.rejects(createProductionBundle({ workspaceRoot: root }), /escaped the workspace/);
});

test('candidate imports cannot traverse a symlinked parent directory', async t => {
  const root = await graphFixture(t, "import './linked/api.js';");
  const outer = await graphFixture(t);
  await symlink(path.join(outer, 'server/nested'), path.join(root, 'server/linked'));
  await assert.rejects(createProductionBundle({ workspaceRoot: root }), /symbolic link/);
});

test('release static tree roots cannot be symlinks', async t => {
  const root = await graphFixture(t), outer = await graphFixture(t);
  await rm(path.join(root, 'dist'), { recursive: true });
  await symlink(path.join(outer, 'dist'), path.join(root, 'dist'));
  await assert.rejects(createProductionBundle({ workspaceRoot: root }), /regular directory/);
});

test('verified bundle reuse leaves payload and manifest untouched', async t => {
  const root = await graphFixture(t), first = await createProductionBundle({ workspaceRoot: root });
  const file = path.join(first.directory, 'server/prepare-production-runtime.js');
  const manifest = path.join(first.directory, 'bundle-manifest.json');
  const before = await Promise.all([lstat(file), lstat(manifest)]);
  const bytes = await Promise.all([readFile(file), readFile(manifest)]);
  const second = await createProductionBundle({ workspaceRoot: root });
  assert.equal(second.reused, true);
  assert.deepEqual(await Promise.all([readFile(file), readFile(manifest)]), bytes);
  assert.deepEqual((await Promise.all([lstat(file), lstat(manifest)])).map(s => [s.ino, s.mtimeMs]), before.map(s => [s.ino, s.mtimeMs]));
});

for (const mode of ['same-size bytes', 'different-size bytes', 'missing payload', 'missing manifest', 'changed manifest', 'invalid manifest JSON', 'extra document', 'extra directory', 'payload is directory', 'file symlink', 'manifest symlink', 'parent symlink', 'bundle symlink', 'output root symlink']) {
  test(`existing release refuses ${mode} without repairing or rewriting it`, async t => {
    const root = await graphFixture(t), first = await createProductionBundle({ workspaceRoot: root });
    const manifest = path.join(first.directory, 'bundle-manifest.json');
    const file = path.join(first.directory, 'server/prepare-production-runtime.js');
    const original = await readFile(file), manifestBytes = await readFile(manifest);
    let witness;
    if (mode === 'same-size bytes' || mode === 'different-size bytes') {
      witness = mode === 'same-size bytes' ? Buffer.from(original.map(byte => byte === 105 ? 106 : byte)) : Buffer.from('synthetic tampered bytes');
      assert.notDeepEqual(witness, original);
      await writeFile(file, witness);
    } else if (mode === 'missing payload') await rm(file);
    else if (mode === 'missing manifest') await rm(manifest);
    else if (mode === 'changed manifest') await writeFile(manifest, JSON.stringify({ ...first.manifest, files: [] }));
    else if (mode === 'invalid manifest JSON') await writeFile(manifest, '{synthetic invalid JSON');
    else if (mode === 'extra document') await writeFile(path.join(first.directory, 'development.md'), 'synthetic internal report');
    else if (mode === 'extra directory') await mkdir(path.join(first.directory, 'unexpected-empty-directory'));
    else if (mode === 'payload is directory') { await rm(file); await mkdir(file); }
    else if (mode === 'file symlink') { await rm(file); await symlink(path.join(root, 'server/prepare-production-runtime.js'), file); }
    else if (mode === 'manifest symlink') {
      const target = path.join(root, 'synthetic-manifest.json');
      await writeFile(target, manifestBytes); await rm(manifest); await symlink(target, manifest);
    } else {
      const target = mode === 'parent symlink' ? path.join(first.directory, 'server') : mode === 'bundle symlink' ? first.directory : path.join(root, '.local-release');
      const relocated = path.join(root, 'relocated-synthetic-artifact');
      await rename(target, relocated); await symlink(relocated, target);
    }
    const retainedManifest = mode === 'missing manifest' ? null : await readFile(manifest);
    const retainedInfo = mode === 'missing manifest' ? null : await lstat(manifest);
    await assert.rejects(createProductionBundle({ workspaceRoot: root }), /Existing release bundle|Release bundle output/);
    if (witness) assert.deepEqual(await readFile(file), witness, 'tampered evidence is retained, not repaired');
    if (mode === 'missing payload') await assert.rejects(lstat(file), { code: 'ENOENT' });
    if (mode === 'missing manifest') await assert.rejects(lstat(manifest), { code: 'ENOENT' });
    else {
      assert.deepEqual(await readFile(manifest), retainedManifest, 'manifest is not rewritten');
      const after = await lstat(manifest);
      assert.deepEqual([after.ino, after.mtimeMs], [retainedInfo.ino, retainedInfo.mtimeMs]);
    }
  });
}

test('worker candidate profiles cover the process catalog and existing production commands with parseable synthetic selectors', async () => {
  assert.deepEqual(RELEASE_WORKER_CANDIDATES.map(p => p.kind).sort(), PRODUCTION_LEASED_PROCESS_KINDS.filter(k => k !== 'agency-api').sort());
  assert.equal(new Set(RELEASE_WORKER_CANDIDATES.map(p => p.entrypoint)).size, 9);
  const commands = Object.values(JSON.parse(await readFile(path.join(workspaceRoot, 'package.json'), 'utf8')).scripts);
  for (const profile of RELEASE_WORKER_CANDIDATES) {
    const command = 'node ' + profile.entrypoint + (profile.kind === 'backup' ? '' : profile.args.length ? ' ' + profile.args.join(' ') : '');
    assert.ok(commands.includes(command), profile.kind);
    const env = releaseWorkerProbeEnvironment(profile);
    assert.ok(!Object.keys(env).some(k => /DATABASE_URL|PASSWORD|SECRET|TOKEN/.test(k)));
    const config = profile.kind === 'backup' ? parseBackupWorkerRuntimeConfig(env) : parseProductionWorkerConfig({ env, workerKind: profile.kind });
    assert.equal(config.compositionId, 'bundle-worker-probe');
    assert.equal(config.agencyId, '11111111-1111-4111-8111-111111111111');
  }
});

test('worker graph construction roots are mandatory even while production registries are disconnected', async t => {
  for (const candidate of [RELEASE_WORKER_CANDIDATES[0].entrypoint, 'server/maintenance/production-maintenance-worker-compositions.js']) {
    const root = await graphFixture(t); await rm(path.join(root, candidate));
    await assert.rejects(createProductionBundle({ workspaceRoot: root }), { code: 'ENOENT' });
  }
});

test('isolated parsing candidates and thread entrypoints cannot disappear from package or manifest', async t => {
  for (const candidate of RELEASE_RUNTIME_COMPONENT_MODULE_PATHS) {
    const root = await graphFixture(t); await rm(path.join(root, candidate));
    await assert.rejects(createProductionBundle({ workspaceRoot: root }), { code: 'ENOENT' });
    const manifest = syntheticManifest();
    manifest.files = manifest.files.filter(file => file.path !== candidate);
    manifest.bundleId = calculateReleaseBundleId(manifest.files, manifest.readiness);
    assert.throws(() => assertReleaseBundleManifest(manifest, manifest.bundleId), /invalid/);
  }
});

test('worker probe guard records swallowed network and subprocess attempts as a failing exit', async t => {
  const root = await mkdtemp(path.join(os.tmpdir(), 'ocs-worker-guard-test-')); t.after(() => rm(root, { recursive: true, force: true }));
  const guard = path.join(root, 'guard.mjs'); await writeFile(guard, WORKER_PROBE_GUARD_SOURCE);
  for (const code of [
    "import net from 'node:net';try{net.createConnection({host:'127.0.0.1',port:9});}catch{}process.exitCode=0;",
    "import cp from 'node:child_process';try{cp.spawn('synthetic-probe-must-never-run');}catch{}process.exitCode=0;",
  ]) {
    const result = childProcess.spawnSync(process.execPath, ['--import', pathToFileURL(guard).href, '--input-type=module', '--eval', code], { encoding: 'utf8', timeout: 5000 });
    assert.equal(result.status, 70); assert.equal(result.stderr, ''); assert.equal(result.stdout, '');
  }
});


test('standard local release entry points require complete persistence coverage before building or packaging', async () => {
  const { scripts } = JSON.parse(await readFile(path.join(workspaceRoot, 'package.json'), 'utf8'));
  assert.equal(scripts['check:persistence-inventory'], 'node --test server/test/persistence-inventory.test.js');
  for (const command of ['package:local-release', 'verify:local-release']) {
    assert.ok(scripts[command].startsWith('npm run check:persistence-inventory && npm run build && '), command);
  }
  assert.ok(!scripts.build.includes('check:persistence-inventory'), 'shared Pages build remains separate from the local release gate');
});
