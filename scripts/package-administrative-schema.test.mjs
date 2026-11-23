import test from 'node:test';
import assert from 'node:assert/strict';
import { appendFile, readFile, readdir, rename, rm, symlink, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { administrativeWorkspace } from '../server/test/administrative-schema-fixture.js';
import { createAdministrativeSchemaArtifact as build, verifyAdministrativeSchemaArtifact as verify } from './package-administrative-schema.mjs';
import { prepareAdministrativeSchema } from '../server/db/administrative-schema.js';

test('offline artifact closes module/SQL inventory, is deterministic and reuses only verified contents', async t => {
  const root = await administrativeWorkspace(t);
  await writeFile(path.join(root, 'server/db/migrations/PRIVATE.md'), 'synthetic private document');
  await writeFile(path.join(root, '.env'), 'SYNTHETIC_PRIVATE_CANARY');
  const a = await build({ workspaceRoot: root }), b = await build({ workspaceRoot: root });
  assert.equal(a.manifest.bundleId, b.manifest.bundleId); assert.equal(a.reused, false); assert.equal(b.reused, true);
  assert.equal(a.verified.files, 494); assert.equal(a.manifest.schemas.tenant.migrations, 475);
  assert.equal(a.manifest.schemas['control-plane'].migrations, 10);
  assert.equal(a.manifest.productionExecutionApproved, false); assert.equal(a.manifest.connectionDiscovery, false);
  assert.ok(a.manifest.files.every(f => !/PRIVATE|\.env|(^|\/)(seeds?|init|tests?)(\/|\.)|\.test\./.test(f.path)));
  const pkg = JSON.parse(await readFile(path.join(a.directory, 'package.json')));
  assert.equal(pkg.dependencies, undefined); assert.equal(pkg.scripts, undefined);
  await assert.rejects(verify({ directory: a.directory }));
  await assert.rejects(verify({ directory: a.directory, expectedId: '0'.repeat(20) }));
});

test('SQL tampering and missing copied modules reject reuse without overwriting the candidate', async t => {
  for (const mutation of ['sql', 'missing']) {
    const root = await administrativeWorkspace(t), a = await build({ workspaceRoot: root });
    const name = mutation === 'sql' ? a.manifest.files.find(f => f.path.endsWith('.sql')).path : 'server/db/migration-runner.js';
    const target = path.join(a.directory, name);
    if (mutation === 'sql') await appendFile(target, '\n-- synthetic corruption\n'); else await rm(target);
    await assert.rejects(verify({ directory: a.directory, expectedId: a.manifest.bundleId }));
    await assert.rejects(build({ workspaceRoot: root }));
    if (mutation === 'sql') assert.match(await readFile(target, 'utf8'), /synthetic corruption/);
    else await assert.rejects(readFile(target), { code: 'ENOENT' });
    assert.ok((await readdir(path.join(root, '.local-release'))).every(n => !n.startsWith('.admin-schema-stage-')));
  }
});

test('unexpected files, manifest authority changes and symlinked artifact roots fail integrity validation', async t => {
  const root = await administrativeWorkspace(t), a = await build({ workspaceRoot: root });
  const check = () => verify({ directory: a.directory, expectedId: a.manifest.bundleId });
  const extra = path.join(a.directory, 'PRIVATE.md'); await writeFile(extra, 'synthetic'); await assert.rejects(check); await rm(extra);
  const manifestPath = path.join(a.directory, 'admin-schema-manifest.json'), original = await readFile(manifestPath);
  await writeFile(manifestPath, JSON.stringify({ ...a.manifest, productionExecutionApproved: true })); await assert.rejects(check); await writeFile(manifestPath, original);
  const linked = path.join(root, 'linked-artifact'); await symlink(a.directory, linked);
  await assert.rejects(verify({ directory: linked, expectedId: a.manifest.bundleId }));
  const target = path.join(a.directory, 'server/db/migration-runner.js');
  await rename(target, path.join(root, 'outside.js')); await symlink(path.join(root, 'outside.js'), target); await assert.rejects(check);
});

test('source symlinks and unclosed dependency graphs reject builds without executing copied modules', async t => {
  for (const kind of ['symlink', 'missing-import', 'network-import']) {
    const root = await administrativeWorkspace(t), target = path.join(root, 'server/db/administrative-schema.js');
    if (kind === 'symlink') { await rename(target, path.join(root, 'outside.js')); await symlink(path.join(root, 'outside.js'), target); }
    else await appendFile(target, `\nimport '${kind === 'missing-import' ? './not-packaged.js' : 'node:http'}';\nthrow new Error('COPIED_SOURCE_EXECUTED');\n`);
    await assert.rejects(build({ workspaceRoot: root }), error => !error.message.includes('COPIED_SOURCE_EXECUTED'));
  }
});

test('administrative execution requires explicit pool and known schema before connecting', async () => {
  let connections = 0; const pool = { connect: async () => { connections++; throw new Error('unexpected'); } };
  for (const options of [undefined, {}, { pool }, { pool, schema: 'arbitrary' }, { pool: {}, schema: 'tenant' }]) await assert.rejects(prepareAdministrativeSchema(options), TypeError);
  assert.equal(connections, 0);
});

test('failed tenant migration unlocks and discards its dedicated connection', async () => {
  const queries = []; let discarded;
  const pool = { connect: async () => ({ query: async q => { queries.push(q); if (q.includes('to_regclass')) throw new Error('synthetic migration failure'); return { rows: [] }; }, release: value => { discarded = value; } }) };
  await assert.rejects(prepareAdministrativeSchema({ pool, schema: 'tenant' }), /synthetic migration failure/);
  assert.match(queries[0], /pg_advisory_lock/); assert.match(queries.at(-1), /pg_advisory_unlock/); assert.equal(discarded, true);
});
