import test from 'node:test';
import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import pg from 'pg';
import { assertOcsTestDatabaseUrl, localAdminDatabaseUrl, localAppDatabaseUrl } from '../db/local-config.js';
import { administrativeWorkspace } from './administrative-schema-fixture.js';
import { createAdministrativeSchemaArtifact, verifyAdministrativeSchemaArtifact } from '../../scripts/package-administrative-schema.mjs';

test('packaged administrative ledger inspection stays read-only and informational across both schemas and damaged metadata', async t => {
  const root = await administrativeWorkspace(t), artifact = await createAdministrativeSchemaArtifact({ workspaceRoot: root });
  assert.equal((await verifyAdministrativeSchemaArtifact({ directory: artifact.directory, expectedId: artifact.manifest.bundleId })).status, 'PASS');
  const { inspectAdministrativeLedger: inspect, prepareAdministrativeSchema: prepare } = await import(pathToFileURL(path.join(artifact.directory, artifact.manifest.entrypoint)).href);
  const url = assertOcsTestDatabaseUrl(localAdminDatabaseUrl(), 'ocs_admin');
  const control = new pg.Client({ connectionString: url.href }); await control.connect();
  const owned = [], pools = [];
  async function database() {
    const name = `ocs_ledger_${process.pid}_${randomBytes(6).toString('hex')}`;
    await control.query(`CREATE DATABASE ${name}`); owned.push(name);
    const target = new URL(url.href); target.pathname = `/${name}`;
    const pool = new pg.Pool({ connectionString: target.href, max: 2 }); pools.push(pool); return pool;
  }
  try {
    const tenant = await database(), cp = await database(), metadata = await database();
    await prepare({ pool: tenant, schema: 'tenant' }); await prepare({ pool: cp, schema: 'control-plane' });
    const first = artifact.manifest.files.find(f => f.path.startsWith('server/db/migrations/'));
    const migration = path.basename(first.path);
    await t.test('current ledger matches every packaged tenant and Control Plane source without execution authority', async () => {
      for (const [pool, schema, count] of [[tenant,'tenant',artifact.manifest.schemas.tenant.migrations],[cp,'control-plane',artifact.manifest.schemas['control-plane'].migrations]]) {
        const report = await inspect({ pool, schema, directory: '/synthetic-untrusted-override' });
        assert.equal(report.status, 'review_required'); assert.equal(report.ledgerState, 'current');
        assert.deepEqual(report.counts, { applied: count, source: count, pending: 0, issues: 0, unknownApplied: 0 });
        assert.equal(report.authorityGranted, false); assert.equal(report.productionEvidence, false);
      }
    });
    await t.test('missing ledger remains absent after inspection', async () => {
      const report = await inspect({ pool: metadata, schema: 'tenant' });
      assert.equal(report.ledgerState, 'empty'); assert.equal(report.pending.length, artifact.manifest.schemas.tenant.migrations);
      assert.equal((await metadata.query("SELECT to_regclass('public.schema_migrations') AS relation")).rows[0].relation, null);
    });
    await t.test('partial ledger is pending without applying its missing migrations', async () => {
      await metadata.query('CREATE TABLE public.schema_migrations(name text PRIMARY KEY,checksum text)');
      await metadata.query('INSERT INTO public.schema_migrations VALUES($1,$2)', [migration,first.sha256]);
      const report = await inspect({ pool: metadata, schema: 'tenant' });
      assert.equal(report.ledgerState, 'pending'); assert.equal(report.counts.pending, artifact.manifest.schemas.tenant.migrations - 1);
      assert.equal((await metadata.query('SELECT count(*)::int AS n FROM schema_migrations')).rows[0].n, 1);
    });
    await t.test('legacy NULL checksum and missing checksum column are never backfilled or upgraded', async () => {
      await metadata.query('UPDATE schema_migrations SET checksum=NULL');
      assert.equal((await inspect({ pool: metadata, schema: 'tenant' })).ledgerState, 'legacy_unverified');
      assert.equal((await metadata.query('SELECT checksum FROM schema_migrations')).rows[0].checksum, null);
      await metadata.query('ALTER TABLE schema_migrations DROP COLUMN checksum');
      assert.equal((await inspect({ pool: metadata, schema: 'tenant' })).ledgerState, 'legacy_unverified');
      assert.equal((await metadata.query("SELECT count(*)::int AS n FROM information_schema.columns WHERE table_name='schema_migrations'AND column_name='checksum'")).rows[0].n, 0);
      await metadata.query('ALTER TABLE schema_migrations ADD COLUMN checksum text');
    });
    await t.test('drift and unknown source names are reported without exporting private ledger contents', async () => {
      await metadata.query('UPDATE schema_migrations SET checksum=$1', ['0'.repeat(64)]);
      const drift = await inspect({ pool: metadata, schema: 'tenant' });
      assert.equal(drift.ledgerState, 'drift'); assert.deepEqual(drift.issues, [{ migration, status: 'drift' }]);
      await metadata.query('INSERT INTO schema_migrations VALUES($1,$2)', ['999_synthetic_private_canary.sql','a'.repeat(64)]);
      const missing = await inspect({ pool: metadata, schema: 'tenant' });
      assert.equal(missing.ledgerState, 'source_missing'); assert.equal(missing.counts.unknownApplied, 1);
      assert.ok(!/canary|000000000000|aaaaaaaaaaaa|Checksum/.test(JSON.stringify(missing)));
      await metadata.query('DELETE FROM schema_migrations WHERE name=$1', ['999_synthetic_private_canary.sql']);
    });
    await t.test('malformed arbitrary metadata fails unavailable without echoing names or claiming absence', async () => {
      await metadata.query('INSERT INTO schema_migrations VALUES($1,NULL)', ['../synthetic-private-canary']);
      const report = await inspect({ pool: metadata, schema: 'tenant' });
      assert.equal(report.status, 'unavailable'); assert.equal(report.counts, undefined); assert.ok(!JSON.stringify(report).includes('canary'));
      await metadata.query('DELETE FROM schema_migrations WHERE name=$1', ['../synthetic-private-canary']);
    });
    await t.test('PostgreSQL rejects a write injected into inspection and no probe table survives', async () => {
      let code, isolation;
      const pool = { connect: async () => { const c = await metadata.connect(); return { query: async (q,args) => {
        if (q.startsWith('SELECT name,')) {
          isolation = (await c.query("SELECT current_setting('transaction_isolation') AS isolation,current_setting('transaction_read_only') AS ro")).rows[0];
          try { await c.query('CREATE TABLE public.synthetic_ledger_write_probe(id integer)'); } catch (error) { code = error.code; throw error; }
        }
        return c.query(q,args);
      }, release: value => c.release(value) }; } };
      assert.equal((await inspect({ pool, schema: 'tenant' })).status, 'unavailable');
      assert.equal(code, '25006'); assert.deepEqual(isolation, { isolation: 'repeatable read', ro: 'on' });
      assert.equal((await metadata.query("SELECT to_regclass('public.synthetic_ledger_write_probe') AS relation")).rows[0].relation, null);
    });
    await t.test('one snapshot remains consistent while a second connection commits a checksum update', async () => {
      await metadata.query('UPDATE schema_migrations SET checksum=$1', ['0'.repeat(64)]);
      let changed = false;
      const pool = { connect: async () => { const c = await metadata.connect(); return { query: async (q,args) => {
        const result = await c.query(q,args);
        if (q.includes('to_regclass') && !changed) { changed = true; await metadata.query('UPDATE schema_migrations SET checksum=$1', [first.sha256]); }
        return result;
      }, release: value => c.release(value) }; } };
      assert.equal((await inspect({ pool, schema: 'tenant' })).ledgerState, 'drift');
      assert.equal((await inspect({ pool: metadata, schema: 'tenant' })).ledgerState, 'pending');
    });
    await t.test('permitted application metadata reads stay informational while denied ledger access returns unavailable', async () => {
      const appUrl = assertOcsTestDatabaseUrl(localAppDatabaseUrl(),'ocs_app');
      const app = new pg.Pool({ connectionString: appUrl.href, max: 1 });
      const target = new URL(appUrl.href); target.pathname = new URL(metadata.options.connectionString).pathname;
      const denied = new pg.Pool({ connectionString: target.href, max: 1 });
      try {
        const permitted = await inspect({ pool: app, schema: 'tenant' });
        assert.equal(permitted.status, 'review_required'); assert.equal(permitted.authorityGranted, false); assert.equal(permitted.productionEvidence, false);
        await metadata.query('REVOKE ALL ON public.schema_migrations FROM ocs_app,PUBLIC');
        assert.equal((await denied.query("SELECT has_table_privilege(current_user,'public.schema_migrations','SELECT') AS allowed")).rows[0].allowed, false);
        assert.equal((await inspect({ pool: denied, schema: 'tenant' })).status, 'unavailable');
      } finally { await app.end(); await denied.end(); }
    });
  } finally {
    for (const pool of pools) await pool.end();
    try { for (const name of owned.reverse()) await control.query(`DROP DATABASE ${name}`); } finally { await control.end(); }
  }
});
