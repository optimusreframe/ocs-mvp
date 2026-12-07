import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile, readdir } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { HISTORICAL_MIGRATION_ROLE_CATALOG as catalog, inspectHistoricalMigrationRoles } from '../db/historical-role-inspection.js';
import { admin, pool as application } from './staff-shared-view-api-fixture.js';

test('historical role inventory covers every literal declaration with exact immutable source and distinct login profiles', async () => {
  const observed=[];
  for(const file of (await readdir(new URL('../db/migrations/',import.meta.url))).filter(x=>x.endsWith('.sql')).sort()){
    const source=await readFile(new URL(`../db/migrations/${file}`,import.meta.url),'utf8');
    for(const match of source.matchAll(/CREATE\s+ROLE\s+([a-z_][a-z0-9_]*)\b([^;]*);/gi))observed.push({role:match[1],migration:file,checksum:createHash('sha256').update(source).digest('hex'),login:/\bLOGIN\b/.test(match[2]),bypassRls:/\bBYPASSRLS\b/.test(match[2])});
  }
  assert.deepEqual(catalog.map(({runnerRecipe,...item})=>item),observed);
  assert.equal(catalog.length,21);
  assert.deepEqual(catalog.filter(x=>x.login).map(x=>x.role),['ocs_scanner']);
  assert.ok(catalog.every(x=>x.runnerRecipe));
  assert.ok(Object.isFrozen(catalog)&&catalog.every(Object.isFrozen));
});

test('fresh metadata review is closed, frozen, read-only, and never grants compatibility or production authority', async () => {
  const report=await inspectHistoricalMigrationRoles({pool:admin});
  assert.equal(report.status,'review_required');assert.deepEqual(report.roles.map(item=>item.role),catalog.map(item=>item.role));
  assert.equal(report.authorityGranted,false);assert.equal(report.productionEvidence,false);
  assert.ok(Object.isFrozen(report)&&Object.isFrozen(report.roles)&&report.roles.every(Object.isFrozen));
  assert.ok(report.roles.every(x=>x.present&&x.migrationState==='matches_pinned_source'));
  assert.equal(report.roles.find(x=>x.role==='ocs_template_binding_transition').markerState,'matches_runner_recipe');
  assert.equal(report.roles.find(x=>x.role==='ocs_scanner').markerState,'matches_runner_recipe');
  assert.ok(report.roles.every(item=>item.markerState==='matches_runner_recipe'));
  for(const name of ['ocs_agency_logo_intent_transition','ocs_agency_logo_public_reader']){
    const item=report.roles.find(role=>role.role===name);
    assert.equal(item.attributes.login,false);
    assert.equal(item.attributes.bypassRls,false);
    assert.deepEqual(item.attributeReview,[]);
  }
  assert.ok(report.roles.find(x=>x.role==='ocs_template_binding_transition').currentPublicSchema.ownedFunctions>0);
  assert.deepEqual(Object.keys(report).sort(),['status','readOnly','metadataOnly','roles','authorityGranted','productionEvidence'].sort());
  const wire=JSON.stringify(report);assert.ok(!/rolpassword|storage_key|setconfig|SCRAM|COMMENT ON|databaseName/.test(wire));
});

test('inspection uses one read-only repeatable snapshot and only fixed metadata queries', async () => {
  const queries=[];let isolation;
  const pool={connect:async()=>{const c=await admin.connect();return{query:async(q,args)=>{queries.push(q);if(q.includes('FROM pg_catalog.pg_authid r WHERE'))isolation=(await c.query("SELECT current_setting('transaction_read_only') AS ro,current_setting('transaction_isolation') AS isolation")).rows[0];return c.query(q,args)},release:discard=>c.release(discard)}}};
  assert.equal((await inspectHistoricalMigrationRoles({pool})).status,'review_required');
  assert.deepEqual(isolation,{ro:'on',isolation:'repeatable read'});
  assert.equal(queries[0],'BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY');assert.equal(queries.at(-1),'COMMIT');
  assert.ok(queries.every(q=>!/\b(INSERT|UPDATE|DELETE|ALTER|CREATE|GRANT|REVOKE)\b/i.test(q)));
});

test('configured scanner credentials, private comments and settings are summarized without disclosure or repair', async () => {
  const role='ocs_policy_job_transition',canary='SYNTHETIC-PRIVATE-ROLE-CANARY';
  const originalMarker=(await admin.query("SELECT shobj_description(oid,'pg_authid') AS marker FROM pg_roles WHERE rolname=$1",[role])).rows[0].marker;
  try{
    await admin.query(`ALTER ROLE ${role} LOGIN INHERIT PASSWORD 'synthetic-owned-role-password' CONNECTION LIMIT 2`);
    await admin.query(`COMMENT ON ROLE ${role} IS '${canary}'`);
    await admin.query(`ALTER ROLE ${role} SET application_name='${canary}'`);
    await admin.query(`GRANT ${role} TO ocs_app`);
    const report=await inspectHistoricalMigrationRoles({pool:admin}),item=report.roles.find(x=>x.role===role);
    assert.equal(item.attributes.login,true);assert.equal(item.attributes.inherit,true);assert.equal(item.attributes.passwordConfigured,true);
    assert.ok(item.attributeReview.includes('passwordConfigured')&&item.attributeReview.includes('login'));
    assert.equal(item.settings,1);assert.equal(item.memberships.incoming,1);assert.equal(item.markerState,'present_unverified');
    assert.ok(!JSON.stringify(report).includes(canary));assert.ok(!JSON.stringify(report).includes('synthetic-owned-role-password'));
    const unchanged=(await admin.query('SELECT rolcanlogin AS login,rolpassword IS NOT NULL AS password FROM pg_authid WHERE rolname=$1',[role])).rows[0];
    assert.deepEqual(unchanged,{login:true,password:true});
  }finally{
    await admin.query(`REVOKE ${role} FROM ocs_app`);await admin.query(`ALTER ROLE ${role} RESET ALL`);
    await admin.query(`ALTER ROLE ${role} NOLOGIN NOINHERIT PASSWORD NULL CONNECTION LIMIT -1`);
    const quoted=(await admin.query('SELECT quote_nullable($1) AS marker',[originalMarker])).rows[0].marker;
    await admin.query(`COMMENT ON ROLE ${role} IS ${quoted}`);
  }
});

test('application pool cannot obtain privileged role metadata and receives no authority or missing-role assertion', async () => {
  const report=await inspectHistoricalMigrationRoles({pool:application});
  assert.equal(report.status,'unavailable');assert.deepEqual(report.roles,[]);assert.equal(report.authorityGranted,false);
});

test('missing, legacy and drifted ledger values remain distinct and never disclose arbitrary recorded data', async () => {
  const report=await inspectHistoricalMigrationRoles({pool:{connect:async()=>({
    query:async q=>({rows:q.includes("to_regclass(")?[{present:true,checksums:true}]:q.startsWith('SELECT name,checksum')?[{name:catalog[0].migration,checksum:'SYNTHETIC-PRIVATE-CANARY'},{name:catalog[1].migration,checksum:'0'.repeat(64)}]:[]}),release:()=>{},
  })}});
  assert.equal(report.status,'review_required');assert.equal(report.roles[0].migrationState,'unverified');assert.equal(report.roles[1].migrationState,'drift');
  assert.equal(report.roles[2].migrationState,'pending');assert.ok(report.roles.every(x=>!x.present));assert.ok(!JSON.stringify(report).includes('CANARY'));
});

test('catalog access failure returns unavailable rather than misreporting absent roles or leaking exception content', async () => {
  let released;const queries=[];
  const report=await inspectHistoricalMigrationRoles({pool:{connect:async()=>({query:async q=>{queries.push(q);if(q.startsWith('SELECT'))throw new Error('SYNTHETIC-PRIVATE-CANARY');return{rows:[]}},release:value=>released=value})}});
  assert.deepEqual(report,{status:'unavailable',readOnly:true,metadataOnly:true,reason:'catalog_unavailable',roles:[],authorityGranted:false,productionEvidence:false});
  assert.equal(queries.at(-1),'ROLLBACK');assert.equal(released,true);assert.ok(!JSON.stringify(report).includes('CANARY'));
});

test('a write injected on the inspection connection is rejected by PostgreSQL read-only mode', async () => {
  let code;
  const pool={connect:async()=>{const c=await admin.connect();return{query:async(q,args)=>{if(q.includes('FROM pg_catalog.pg_authid r WHERE')){try{await c.query('CREATE TABLE public.synthetic_role_inspection_write_probe(id integer)')}catch(e){code=e.code;throw e}}return c.query(q,args)},release:discard=>c.release(discard)}}};
  assert.equal((await inspectHistoricalMigrationRoles({pool})).status,'unavailable');assert.equal(code,'25006');
  assert.equal((await admin.query("SELECT to_regclass('public.synthetic_role_inspection_write_probe') AS relation")).rows[0].relation,null);
});
