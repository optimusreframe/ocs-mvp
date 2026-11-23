import test from 'node:test';
import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import pg from 'pg';
import { assertOcsTestDatabaseUrl, localAdminDatabaseUrl } from '../db/local-config.js';
import { administrativeWorkspace } from './administrative-schema-fixture.js';
import { createAdministrativeSchemaArtifact, verifyAdministrativeSchemaArtifact } from '../../scripts/package-administrative-schema.mjs';

test('verified administrative artifact applies tenant and control-plane schemas through explicit disposable pools', async t => {
  const root = await administrativeWorkspace(t);
  const artifact = await createAdministrativeSchemaArtifact({ workspaceRoot: root });
  assert.equal((await verifyAdministrativeSchemaArtifact({ directory: artifact.directory, expectedId: artifact.manifest.bundleId })).status, 'PASS');
  const { prepareAdministrativeSchema, inspectAdministrativeRoles } = await import(pathToFileURL(path.join(artifact.directory, artifact.manifest.entrypoint)).href);
  const url = assertOcsTestDatabaseUrl(localAdminDatabaseUrl(), 'ocs_admin');
  const control = new pg.Client({ connectionString: url.href }); await control.connect();
  const results = [];
  try {
    for (const [schema, count] of [['tenant', artifact.manifest.schemas.tenant.migrations], ['control-plane', artifact.manifest.schemas['control-plane'].migrations]]) {
      const database = `ocs_admin_artifact_${process.pid}_${randomBytes(6).toString('hex')}`;
      assert.match(database, /^ocs_admin_artifact_[0-9]+_[a-f0-9]{12}$/);
      await control.query(`CREATE DATABASE "${database}"`);
      const target = new URL(url.href); target.pathname = `/${database}`;
      const pool = new pg.Pool({ connectionString: target.href, max: 1 });
      try {
        const first = await prepareAdministrativeSchema({ pool, schema, directory: '/synthetic-untrusted-override' });
        assert.deepEqual(first, { appliedCount: count, backfilledCount: 0, migrationCount: count });
        assert.deepEqual(await prepareAdministrativeSchema({ pool, schema }), { appliedCount: 0, backfilledCount: 0, migrationCount: count });
        const ledger = (await pool.query('SELECT name, checksum FROM schema_migrations ORDER BY name')).rows;
        assert.equal(ledger.length, count);
        const directory = artifact.manifest.schemas[schema].directory;
        assert.deepEqual(ledger.map(r => [r.name, r.checksum]), artifact.manifest.files.filter(f => f.path.startsWith(`${directory}/`)).map(f => [path.basename(f.path), f.sha256]));
        if (schema === 'tenant') {
          const review = await inspectAdministrativeRoles({ pool });
          assert.equal(review.status, 'review_required'); assert.equal(review.productionEvidence, false); assert.equal(review.authorityGranted, false);
          assert.equal(review.roles.length, 21); assert.ok(review.roles.every(r => r.present && r.markerState === 'matches_runner_recipe' && r.migrationState === 'matches_pinned_source'));
        }
        results.push({ schema, migrations: count, noop: true });
      } finally { await pool.end(); await control.query(`DROP DATABASE "${database}"`); }
    }
  } finally { await control.end(); }
  assert.equal(results.length, 2);
});
