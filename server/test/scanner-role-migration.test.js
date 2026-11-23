import test, { after } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { Client } from 'pg';
import { localAdminDatabaseUrl, assertOcsTestDatabaseUrl } from '../db/local-config.js';
import { migrationSqlBody, applyMigrationAtomically } from '../db/migration-runner.js';
import { historicalGlobalRoleRecipe, prepareHistoricalGlobalRole } from '../db/migration-global-roles.js';

const name='018_document_scan_worker.sql';
const source=await readFile(new URL(`../db/migrations/${name}`,import.meta.url),'utf8');
const recipe=historicalGlobalRoleRecipe(name,source,migrationSqlBody(source));
const client=new Client({connectionString:assertOcsTestDatabaseUrl(localAdminDatabaseUrl(),'ocs_admin').href});
await client.connect();after(()=>client.end());
const rejected=code=>e=>e.code===code&&!e.message.includes('SCRAM');
async function tx(run){await client.query('BEGIN');try{await run()}finally{await client.query('ROLLBACK')}}
const worker=(await client.query("SELECT quote_ident(member.rolname) AS quoted FROM pg_auth_members m JOIN pg_roles target ON target.oid=m.roleid JOIN pg_roles member ON member.oid=m.member WHERE target.rolname='ocs_scanner' AND member.rolname LIKE 'ocs_scan_test_%'")).rows[0]?.quoted;

test('018 compatibility pins original source and removes only its exact global role mutations',async()=>{
 assert.equal(recipe.profile,'scanner-login');assert.ok(recipe.declaration.includes('LOGIN')&&recipe.declaration.includes('NOBYPASSRLS'));
 assert.ok(!/ALTER ROLE ocs_scanner|COMMENT ON ROLE ocs_scanner|CREATE ROLE ocs_scanner/.test(recipe.remainingSql));
 assert.ok(recipe.remainingSql.includes('CREATE TRIGGER documents_scanner_transition_guard'));
 const calls=[];await assert.rejects(applyMigrationAtomically({query:async q=>calls.push(q)},name,source+'\n'),rejected('OCS_MIGRATION_ROLE_SOURCE_DRIFT'));assert.deepEqual(calls,[]);
});

test('marked scanner preserves configured password, OID and legitimate scanner worker membership without role DCL',async()=>{
 assert.ok(worker,'real API runner supplies a dedicated NOINHERIT scanner login');
 await tx(async()=>{
  await client.query("ALTER ROLE ocs_scanner PASSWORD 'synthetic-scanner-migration-canary'");
  const before=(await client.query("SELECT oid,rolpassword IS NOT NULL AS configured,shobj_description(oid,'pg_authid') AS marker FROM pg_authid WHERE rolname='ocs_scanner'")).rows[0];
  const calls=[];await prepareHistoricalGlobalRole({query:(q,args)=>{calls.push(q);return client.query(q,args)}},recipe);
  const after=(await client.query("SELECT oid,rolpassword IS NOT NULL AS configured,shobj_description(oid,'pg_authid') AS marker FROM pg_authid WHERE rolname='ocs_scanner'")).rows[0];
  assert.deepEqual(after,before);assert.equal(after.configured,true);assert.equal(after.marker,recipe.marker);
  assert.ok(calls.every(q=>!/^\s*(ALTER|CREATE|COMMENT|GRANT|REVOKE)\b/i.test(q)));
 });
});

test('unmarked scanner fails closed without adopting or clearing its configured credential',async()=>{
 await tx(async()=>{await client.query("ALTER ROLE ocs_scanner PASSWORD 'synthetic-scanner-migration-canary'");await client.query('COMMENT ON ROLE ocs_scanner IS NULL');await assert.rejects(prepareHistoricalGlobalRole(client,recipe),rejected('OCS_MIGRATION_ROLE_UNATTESTED'));assert.equal((await client.query("SELECT rolpassword IS NOT NULL AS configured FROM pg_authid WHERE rolname='ocs_scanner'")).rows[0].configured,true)});
});

test('scanner role rejects unsafe attributes and settings without repairing them',async()=>{
 for(const option of ['NOLOGIN','SUPERUSER','INHERIT','CREATEDB','CREATEROLE','REPLICATION','BYPASSRLS','CONNECTION LIMIT 2',"VALID UNTIL '2099-01-01'","SET statement_timeout='1s'"]){await tx(async()=>{await client.query(`ALTER ROLE ocs_scanner ${option}`);await assert.rejects(prepareHistoricalGlobalRole(client,recipe),rejected('OCS_MIGRATION_ROLE_INCOMPATIBLE'))})}
});

test('scanner rejects application membership, outgoing capability and object ownership',async()=>{
 for(const run of [()=>client.query('GRANT ocs_scanner TO ocs_app'),()=>client.query('GRANT ocs_app TO ocs_scanner'),async()=>{await client.query('CREATE TABLE public.synthetic_scanner_owner_probe(id integer)');await client.query('ALTER TABLE public.synthetic_scanner_owner_probe OWNER TO ocs_scanner')}])await tx(async()=>{await run();await assert.rejects(prepareHistoricalGlobalRole(client,recipe),rejected('OCS_MIGRATION_ROLE_INCOMPATIBLE'))});
});

test('scanner incoming login requires bounded attributes, exclusive membership and no ownership or role settings',async()=>{
 assert.ok(worker);
 for(const option of ['NOLOGIN','SUPERUSER','INHERIT','CREATEDB','CREATEROLE','REPLICATION','BYPASSRLS',"SET statement_timeout='1s'"]){await tx(async()=>{await client.query(`ALTER ROLE ${worker} ${option}`);await assert.rejects(prepareHistoricalGlobalRole(client,recipe),rejected('OCS_MIGRATION_ROLE_INCOMPATIBLE'))})}
 for(const run of [()=>client.query(`GRANT ocs_app TO ${worker}`),()=>client.query(`GRANT ${worker} TO ocs_app`),async()=>{await client.query('CREATE TABLE public.synthetic_scanner_worker_owner_probe(id integer)');await client.query(`ALTER TABLE public.synthetic_scanner_worker_owner_probe OWNER TO ${worker}`)}])await tx(async()=>{await run();await assert.rejects(prepareHistoricalGlobalRole(client,recipe),rejected('OCS_MIGRATION_ROLE_INCOMPATIBLE'))});
});

test('scanner incoming membership rejects admin, inherit and disabled SET options',async()=>{
 for(const option of ['ADMIN TRUE','INHERIT TRUE','SET FALSE'])await tx(async()=>{await client.query(`GRANT ocs_scanner TO ${worker} WITH ${option}`);await assert.rejects(prepareHistoricalGlobalRole(client,recipe),rejected('OCS_MIGRATION_ROLE_INCOMPATIBLE'))});
});

test('application still cannot assume scanner role and repeated old 018 DDL failure preserves ledger',async()=>{
 const ledger=(await client.query('SELECT name,checksum FROM schema_migrations ORDER BY name')).rows;
 await assert.rejects(applyMigrationAtomically(client,name,source),e=>e.code==='42701');
 assert.deepEqual((await client.query('SELECT name,checksum FROM schema_migrations ORDER BY name')).rows,ledger);
 assert.equal((await client.query("SELECT pg_has_role('ocs_app','ocs_scanner','MEMBER') AS member")).rows[0].member,false);
});
