import test, { after } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { Client } from 'pg';
import { assertOcsTestDatabaseUrl, localAdminDatabaseUrl } from '../db/local-config.js';
import { historicalGlobalRoleRecipe, prepareHistoricalGlobalRole } from '../db/migration-global-roles.js';
import { migrationSqlBody, applyMigrationAtomically } from '../db/migration-runner.js';
const names=['249_guard_backup_expiry_with_tenant_holds.sql','259_portal_delivery_worker_lease.sql','279_automation_schedule_worker.sql'];
const sources=await Promise.all(names.map(n=>readFile(new URL(`../db/migrations/${n}`,import.meta.url),'utf8')));
const groups=sources.map((s,i)=>historicalGlobalRoleRecipe(names[i],s,migrationSqlBody(s)));
const c=new Client({connectionString:assertOcsTestDatabaseUrl(localAdminDatabaseUrl(),'ocs_admin').href});await c.connect();after(()=>c.end());
async function tx(run){await c.query('BEGIN');try{await run()}finally{await c.query('ROLLBACK')}}
const rejected=code=>e=>e.code===code&&!e.message.includes('SCRAM');

test('three source-pinned groups preserve six individual profiles with one body and immutable descriptors',async()=>{
 assert.equal(groups.flatMap(g=>g.roles).length,6);assert.equal(groups.flatMap(g=>g.roles).filter(r=>r.bypassRls).length,1);assert.equal(groups.flatMap(g=>g.roles).filter(r=>r.allowWorkerMembers).length,2);
 for(let i=0;i<groups.length;i++){
  const g=groups[i];assert.equal(g.profile,'role-group');assert.equal(g.roles.length,2);assert.ok(Object.isFrozen(g)&&Object.isFrozen(g.roles)&&g.roles.every(Object.isFrozen));
  for(const r of g.roles){const declaration=sources[i].match(new RegExp('CREATE ROLE '+r.role+'\\b[^;]*;'))?.[0];assert.ok(declaration);assert.equal(r.bypassRls,/\bBYPASSRLS\b/.test(declaration));assert.ok(!new RegExp('(?:CREATE|ALTER|COMMENT ON) ROLE '+r.role+'\\b').test(g.remainingSql))}
  const calls=[];await assert.rejects(applyMigrationAtomically({query:async q=>calls.push(q)},names[i],sources[i]+'\n'),rejected('OCS_MIGRATION_ROLE_SOURCE_DRIFT'));assert.deepEqual(calls,[]);
 }
});

test('group children cannot be prepared separately to bypass collective validation',async()=>{
 for(const g of groups)for(const r of g.roles){const calls=[];await assert.rejects(prepareHistoricalGlobalRole({query:async q=>calls.push(q)},r),rejected('OCS_MIGRATION_ROLE_SOURCE_DRIFT'));assert.deepEqual(calls,[])}
});

test('valid groups inspect both existing roles before any role DCL and preserve marker and OID',async()=>{
 for(const g of groups)await tx(async()=>{const names=g.roles.map(r=>r.role);const before=(await c.query("SELECT rolname,oid,rolcanlogin,rolbypassrls,shobj_description(oid,'pg_authid') AS marker FROM pg_roles WHERE rolname=ANY($1)ORDER BY rolname",[names])).rows;const calls=[];await prepareHistoricalGlobalRole({query:(q,args)=>{calls.push(q);return c.query(q,args)}},g);assert.equal(calls.filter(q=>q.includes('FROM pg_catalog.pg_authid r WHERE')).length,2);assert.ok(calls.every(q=>!/^\s*(CREATE|ALTER|COMMENT|GRANT|REVOKE)\b/i.test(q)));assert.deepEqual((await c.query("SELECT rolname,oid,rolcanlogin,rolbypassrls,shobj_description(oid,'pg_authid') AS marker FROM pg_roles WHERE rolname=ANY($1)ORDER BY rolname",[names])).rows,before)});
});

test('unknown second role rejects the complete group without changing either existing role',async()=>{
 for(const g of groups)await tx(async()=>{await c.query(`COMMENT ON ROLE ${g.roles[1].role} IS NULL`);const calls=[];await assert.rejects(prepareHistoricalGlobalRole({query:(q,args)=>{calls.push(q);return c.query(q,args)}},g),rejected('OCS_MIGRATION_ROLE_UNATTESTED'));assert.ok(calls.every(q=>!/^\s*(CREATE|ALTER|COMMENT|GRANT|REVOKE)\b/i.test(q)));assert.equal((await c.query("SELECT shobj_description(oid,'pg_authid') AS marker FROM pg_roles WHERE rolname=$1",[g.roles[1].role])).rows[0].marker,null)});
});

test('every group role rejects unsafe login, bypass flip, inheritance and application membership',async()=>{
 for(const g of groups)for(const r of g.roles){for(const option of ['LOGIN','INHERIT','SUPERUSER',r.bypassRls?'NOBYPASSRLS':'BYPASSRLS'])await tx(async()=>{await c.query(`ALTER ROLE ${r.role} ${option}`);await assert.rejects(prepareHistoricalGlobalRole(c,g),rejected('OCS_MIGRATION_ROLE_INCOMPATIBLE'))});await tx(async()=>{await c.query(`GRANT ${r.role} TO ocs_app`);await assert.rejects(prepareHistoricalGlobalRole(c,g),rejected('OCS_MIGRATION_ROLE_INCOMPATIBLE'))})}
});

test('capability children retain legitimate dedicated worker members while owner children prohibit them',async()=>{
 for(const g of groups)for(const r of g.roles)await tx(async()=>{await c.query("CREATE ROLE ocs_t2140_fixture LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOINHERIT NOREPLICATION NOBYPASSRLS PASSWORD 'synthetic-worker-fixture'");await c.query(`GRANT ${r.role} TO ocs_t2140_fixture`);if(r.allowWorkerMembers)await prepareHistoricalGlobalRole(c,g);else await assert.rejects(prepareHistoricalGlobalRole(c,g),rejected('OCS_MIGRATION_ROLE_INCOMPATIBLE'))});
});

test('group parent password, settings and extra role grants are rejected without normalization',async()=>{
 for(const g of groups)for(const r of g.roles)for(const run of [()=>c.query(`ALTER ROLE ${r.role} PASSWORD 'synthetic-parent-fixture'`),()=>c.query(`ALTER ROLE ${r.role} SET statement_timeout='1s'`),()=>c.query(`GRANT ocs_app TO ${r.role}`)])await tx(async()=>{await run();await assert.rejects(prepareHistoricalGlobalRole(c,g),rejected('OCS_MIGRATION_ROLE_INCOMPATIBLE'))});
});

test('application cannot assume any of the six grouped roles',async()=>{
 for(const g of groups)for(const r of g.roles)assert.equal((await c.query("SELECT pg_has_role('ocs_app',$1,'MEMBER') AS member",[r.role])).rows[0].member,false);
});
