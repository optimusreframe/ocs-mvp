import test, { after } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { Client } from 'pg';
import { assertOcsTestDatabaseUrl, localAdminDatabaseUrl } from '../db/local-config.js';
import { historicalGlobalRoleRecipe, prepareHistoricalGlobalRole } from '../db/migration-global-roles.js';
import { migrationSqlBody, applyMigrationAtomically } from '../db/migration-runner.js';
import { isApplicationDatabaseLoginRole } from '../production-database-login.js';
const names=['093_policy_extraction_worker_lease.sql','157_claim_export_worker_lease.sql','253_document_blob_retention_worker_lease.sql','338_encrypted_provider_import_checkpoints.sql'];
const sources=await Promise.all(names.map(n=>readFile(new URL(`../db/migrations/${n}`,import.meta.url),'utf8')));
const recipes=sources.map((s,i)=>historicalGlobalRoleRecipe(names[i],s,migrationSqlBody(s)));
const c=new Client({connectionString:assertOcsTestDatabaseUrl(localAdminDatabaseUrl(),'ocs_admin').href});await c.connect();after(()=>c.end());
async function tx(run){await c.query('BEGIN');try{await run()}finally{await c.query('ROLLBACK')}}
const rejected=code=>e=>e.code===code&&!e.message.includes('SCRAM');
const worker='ocs_t2139_worker';
async function member(r){await c.query(`CREATE ROLE ${worker} LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOINHERIT NOREPLICATION NOBYPASSRLS PASSWORD 'synthetic-worker-fixture'`);await c.query(`GRANT ${r.role} TO ${worker}`)}

test('four worker recipes pin original SQL and independently preserve NOLOGIN, NOBYPASS and allowed worker membership',async()=>{
 for(let i=0;i<recipes.length;i++){
  const r=recipes[i];assert.equal(r.profile,'worker-capability');assert.equal(r.bypassRls,false);assert.equal(r.allowWorkerMembers,true);
  assert.ok(/NOLOGIN/.test(r.declaration)&&/NOBYPASSRLS/.test(r.declaration));
  assert.ok(!new RegExp('(?:CREATE|ALTER|COMMENT ON) ROLE '+r.role+'\\b').test(r.remainingSql));
  const calls=[];await assert.rejects(applyMigrationAtomically({query:async q=>calls.push(q)},names[i],sources[i]+'\n'),rejected('OCS_MIGRATION_ROLE_SOURCE_DRIFT'));assert.deepEqual(calls,[]);
 }
});

test('marked capabilities accept dedicated login members without changing credentials, memberships, OID or marker',async()=>{
 for(const r of recipes)await tx(async()=>{await member(r);const before=(await c.query("SELECT oid,rolcanlogin AS login,rolbypassrls AS bypass,rolpassword IS NULL AS no_password,shobj_description(oid,'pg_authid') AS marker FROM pg_authid WHERE rolname=$1",[r.role])).rows[0];const calls=[];await prepareHistoricalGlobalRole({query:(q,args)=>{calls.push(q);return c.query(q,args)}},r);assert.deepEqual((await c.query("SELECT oid,rolcanlogin AS login,rolbypassrls AS bypass,rolpassword IS NULL AS no_password,shobj_description(oid,'pg_authid') AS marker FROM pg_authid WHERE rolname=$1",[r.role])).rows[0],before);assert.deepEqual([before.login,before.bypass,before.no_password,before.marker],[false,false,true,r.marker]);assert.equal((await c.query("SELECT rolpassword IS NOT NULL AS configured FROM pg_authid WHERE rolname=$1",[worker])).rows[0].configured,true);assert.ok(calls.every(q=>!/^\s*(CREATE|ALTER|COMMENT|GRANT|REVOKE)\b/i.test(q)))});
});

test('compatible-looking but unmarked worker capabilities are not adopted',async()=>{
 for(const r of recipes)await tx(async()=>{await c.query(`COMMENT ON ROLE ${r.role} IS NULL`);await assert.rejects(prepareHistoricalGlobalRole(c,r),rejected('OCS_MIGRATION_ROLE_UNATTESTED'))});
});

test('worker capabilities reject elevated flags, password, expiry, settings and outgoing memberships',async()=>{
 for(const r of recipes)for(const option of ['LOGIN','SUPERUSER','INHERIT','CREATEDB','CREATEROLE','REPLICATION','BYPASSRLS',"PASSWORD 'synthetic-parent-fixture'","VALID UNTIL '2099-01-01'",'CONNECTION LIMIT 2',"SET statement_timeout='1s'"])await tx(async()=>{await c.query(`ALTER ROLE ${r.role} ${option}`);await assert.rejects(prepareHistoricalGlobalRole(c,r),rejected('OCS_MIGRATION_ROLE_INCOMPATIBLE'))});
 for(const r of recipes)await tx(async()=>{await c.query(`GRANT ocs_app TO ${r.role}`);await assert.rejects(prepareHistoricalGlobalRole(c,r),rejected('OCS_MIGRATION_ROLE_INCOMPATIBLE'))});
});

test('canonical and versioned application logins cannot be accepted as worker members',async()=>{
 for(const r of recipes)for(const app of ['ocs_app','ocs_app_v2139'])await tx(async()=>{assert.equal(isApplicationDatabaseLoginRole(app),true);if(app!=='ocs_app')await c.query(`CREATE ROLE ${app} LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOINHERIT NOREPLICATION NOBYPASSRLS`);await c.query(`GRANT ${r.role} TO ${app}`);await assert.rejects(prepareHistoricalGlobalRole(c,r),rejected('OCS_MIGRATION_ROLE_INCOMPATIBLE'))});
});

test('worker login members reject privilege, admin/inherit/SET options and settings',async()=>{
 for(const r of recipes)for(const option of ['SUPERUSER','INHERIT','CREATEROLE','CREATEDB','REPLICATION','BYPASSRLS','NOLOGIN',"SET statement_timeout='1s'"])await tx(async()=>{await member(r);await c.query(`ALTER ROLE ${worker} ${option}`);await assert.rejects(prepareHistoricalGlobalRole(c,r),rejected('OCS_MIGRATION_ROLE_INCOMPATIBLE'))});
 for(const r of recipes)for(const option of ['ADMIN TRUE','INHERIT TRUE','SET FALSE'])await tx(async()=>{await member(r);await c.query(`GRANT ${r.role} TO ${worker} WITH ${option}`);await assert.rejects(prepareHistoricalGlobalRole(c,r),rejected('OCS_MIGRATION_ROLE_INCOMPATIBLE'))});
});

test('capabilities and worker logins reject object ownership and mixed role grants',async()=>{
 for(const r of recipes)for(const owner of [r.role,worker])await tx(async()=>{await member(r);await c.query('CREATE TABLE public.synthetic_capability_owner_probe(id integer)');await c.query(`ALTER TABLE public.synthetic_capability_owner_probe OWNER TO ${owner}`);await assert.rejects(prepareHistoricalGlobalRole(c,r),rejected('OCS_MIGRATION_ROLE_INCOMPATIBLE'))});
 for(const r of recipes)await tx(async()=>{await member(r);await c.query(`GRANT ocs_app TO ${worker}`);await assert.rejects(prepareHistoricalGlobalRole(c,r),rejected('OCS_MIGRATION_ROLE_INCOMPATIBLE'))});
});

test('application has no capability memberships after migration and remains unable to assume them',async()=>{
 for(const r of recipes)assert.equal((await c.query("SELECT pg_has_role('ocs_app',$1,'MEMBER') AS member",[r.role])).rows[0].member,false);
});
