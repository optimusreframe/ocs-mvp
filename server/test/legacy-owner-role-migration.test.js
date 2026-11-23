import test, { after } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { Client } from 'pg';
import { localAdminDatabaseUrl, assertOcsTestDatabaseUrl } from '../db/local-config.js';
import { historicalGlobalRoleRecipe, prepareHistoricalGlobalRole } from '../db/migration-global-roles.js';
import { applyMigrationAtomically, migrationSqlBody } from '../db/migration-runner.js';
const names=['082_scanner_sealed_transition.sql','091_policy_extraction_job_cancel.sql','156_claim_export_job_api_transitions.sql','199_local_contact_verification_challenges.sql','243_agency_ai_usage_ledger.sql','322_scanner_dedicated_database_identity_check.sql'];
const sources=await Promise.all(names.map(name=>readFile(new URL(`../db/migrations/${name}`,import.meta.url),'utf8')));
const recipes=sources.map((s,i)=>historicalGlobalRoleRecipe(names[i],s,migrationSqlBody(s)));
const c=new Client({connectionString:assertOcsTestDatabaseUrl(localAdminDatabaseUrl(),'ocs_admin').href});await c.connect();after(()=>c.end());
async function tx(run){await c.query('BEGIN');try{await run()}finally{await c.query('ROLLBACK')}}
const rejected=code=>e=>e.code===code&&!e.message.includes('SCRAM');

test('six immutable owner recipes preserve four BYPASS and two NOBYPASS profiles and reject source drift before a transaction',async()=>{
 assert.equal(recipes.filter(r=>r.bypassRls).length,4);assert.equal(recipes.filter(r=>!r.bypassRls).length,2);
 for(let i=0;i<recipes.length;i++){
  const r=recipes[i];assert.ok(r.declaration.includes('NOLOGIN'));assert.equal(r.profile,r.bypassRls?'sealed-owner':'sealed-owner-no-bypass');
  const declared=sources[i].match(new RegExp('CREATE ROLE '+r.role+'\\b[^;]*;'))?.[0];
  assert.ok(declared);assert.equal(r.bypassRls,/\bBYPASSRLS\b/.test(declared),'each owner preserves its own source profile, beyond aggregate role counts');
  assert.ok(!new RegExp('(?:CREATE|ALTER|COMMENT ON) ROLE '+r.role+'\\b').test(r.remainingSql));
  const queries=[];await assert.rejects(applyMigrationAtomically({query:async q=>queries.push(q)},names[i],sources[i]+'\n'),rejected('OCS_MIGRATION_ROLE_SOURCE_DRIFT'));assert.deepEqual(queries,[]);
 }
});

test('marked owners reuse without global role mutation while retaining the exact declared bypass attribute and OID',async()=>{
 for(const r of recipes)await tx(async()=>{
  const before=(await c.query("SELECT oid,rolcanlogin AS login,rolbypassrls AS bypass,shobj_description(oid,'pg_authid') AS marker FROM pg_roles WHERE rolname=$1",[r.role])).rows[0];
  const queries=[];await prepareHistoricalGlobalRole({query:(q,args)=>{queries.push(q);return c.query(q,args)}},r);
  assert.equal(before.login,false);assert.equal(before.bypass,r.bypassRls);assert.equal(before.marker,r.marker);
  assert.deepEqual((await c.query("SELECT oid,rolcanlogin AS login,rolbypassrls AS bypass,shobj_description(oid,'pg_authid') AS marker FROM pg_roles WHERE rolname=$1",[r.role])).rows[0],before);
  assert.ok(queries.every(q=>!/^\s*(ALTER|CREATE|COMMENT|GRANT|REVOKE)\b/i.test(q)));
 });
});

test('unmarked owners are rejected without automatic adoption or rewriting legacy attributes',async()=>{
 for(const r of recipes)await tx(async()=>{await c.query(`COMMENT ON ROLE ${r.role} IS NULL`);await assert.rejects(prepareHistoricalGlobalRole(c,r),rejected('OCS_MIGRATION_ROLE_UNATTESTED'));assert.equal((await c.query("SELECT shobj_description(oid,'pg_authid') AS marker FROM pg_roles WHERE rolname=$1",[r.role])).rows[0].marker,null)});
});

test('both directions of BYPASS mismatch, login and privileged attributes reject for every owner',async()=>{
 for(const r of recipes)for(const option of ['LOGIN','SUPERUSER','INHERIT','CREATEDB','CREATEROLE','REPLICATION',r.bypassRls?'NOBYPASSRLS':'BYPASSRLS'])await tx(async()=>{await c.query(`ALTER ROLE ${r.role} ${option}`);await assert.rejects(prepareHistoricalGlobalRole(c,r),rejected('OCS_MIGRATION_ROLE_INCOMPATIBLE'))});
});

test('sealed owners reject configured password, expiry, connection overrides and role settings without clearing them',async()=>{
 for(const r of recipes)for(const option of ["PASSWORD 'synthetic-private-owner-credential'","VALID UNTIL '2099-01-01'",'CONNECTION LIMIT 2',"SET statement_timeout='1s'"])await tx(async()=>{await c.query(`ALTER ROLE ${r.role} ${option}`);await assert.rejects(prepareHistoricalGlobalRole(c,r),rejected('OCS_MIGRATION_ROLE_INCOMPATIBLE'))});
});

test('incoming application membership and outgoing role membership cannot be normalized into accepted ownership',async()=>{
 for(const r of recipes)for(const sql of [`GRANT ${r.role} TO ocs_app`,`GRANT ocs_app TO ${r.role}`])await tx(async()=>{await c.query(sql);await assert.rejects(prepareHistoricalGlobalRole(c,r),rejected('OCS_MIGRATION_ROLE_INCOMPATIBLE'))});
});

test('six public application role checks remain unable to assume the sealed owner roles',async()=>{
 for(const r of recipes)assert.equal((await c.query("SELECT pg_has_role('ocs_app',$1,'MEMBER') AS member",[r.role])).rows[0].member,false);
});
