const WORKER_LOGIN='ocs_automation_scheduled_worker_local';
const WORKER_ACTOR_ID='00000000-0000-4000-8000-000000000022';
const UUID=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
export const LOCAL_AUTOMATION_SCHEDULE_WORKER_ACTOR_ID=WORKER_ACTOR_ID;
const validLogin=(role)=>role===WORKER_LOGIN||/^ocs_automation_test_[a-z0-9_]+$/i.test(role??'');

export async function revokeDirectAutomationScheduleWorkerPrivileges({adminClient,role=WORKER_LOGIN}={}){
  if(!adminClient||typeof adminClient.query!=='function'||!validLogin(role))throw new TypeError('Automation worker privilege cleanup requires a local worker login.');
  for(const object of ['SCHEMA public','ALL TABLES IN SCHEMA public','ALL SEQUENCES IN SCHEMA public','ALL FUNCTIONS IN SCHEMA public'])await adminClient.query(`REVOKE ALL PRIVILEGES ON ${object} FROM ${role}`);
}

export async function provisionLocalAutomationScheduleWorkerRole({adminClient,password,agencyId,role=WORKER_LOGIN,identityRole='ocs_automation_scheduled_worker'}={}){
  if(!adminClient||typeof adminClient.query!=='function')throw new TypeError('Local automation worker provisioning requires an admin database client.');
  if(typeof password!=='string'||password.length<32||/[\u0000\r\n]/.test(password))throw new TypeError('Local automation worker password must be a generated secret of at least 32 characters.');
  if(!UUID.test(agencyId??'')||!validLogin(role)||identityRole!=='ocs_automation_scheduled_worker')throw new TypeError('Local automation worker identity is invalid.');
  await adminClient.query('BEGIN');
  try{
    const capability=(await adminClient.query("SELECT rolcanlogin,rolsuper,rolcreatedb,rolcreaterole,rolbypassrls FROM pg_roles WHERE rolname='ocs_automation_scheduled_worker'")).rows[0];
    if(!capability||capability.rolcanlogin||capability.rolsuper||capability.rolcreatedb||capability.rolcreaterole||capability.rolbypassrls)throw new Error('Automation worker capability role is missing or unsafe. Apply reviewed local migrations first.');
    const current=(await adminClient.query('SELECT rolcanlogin,rolsuper,rolcreatedb,rolcreaterole,rolbypassrls FROM pg_roles WHERE rolname=$1',[role])).rows[0];
    if(current&&(current.rolsuper||current.rolcreatedb||current.rolcreaterole||current.rolbypassrls))throw new Error('Local automation worker login has elevated privileges.');
    if(current){
      const owner=(await adminClient.query(`SELECT EXISTS(SELECT 1 FROM pg_class c JOIN pg_roles r ON r.oid=c.relowner WHERE r.rolname=$1 AND c.relkind IN ('r','p','v','m','S','f')) OR EXISTS(SELECT 1 FROM pg_proc p JOIN pg_roles r ON r.oid=p.proowner WHERE r.rolname=$1) OR EXISTS(SELECT 1 FROM pg_namespace n JOIN pg_roles r ON r.oid=n.nspowner WHERE r.rolname=$1) AS owns_objects`,[role])).rows[0];
      if(owner?.owns_objects)throw new Error('Local automation worker login owns database objects.');
    }
    const memberships=(await adminClient.query(`SELECT granted.rolname FROM pg_auth_members m JOIN pg_roles granted ON granted.oid=m.roleid JOIN pg_roles member ON member.oid=m.member WHERE member.rolname=$1`,[role])).rows.map(row=>row.rolname);
    if(memberships.some(name=>name!=='ocs_automation_scheduled_worker'))throw new Error('Local automation worker login has unexpected role memberships.');
    const mapping=(await adminClient.query('SELECT worker_actor_id FROM agency_automation_scheduled_worker_identities WHERE agency_id=$1 AND db_role=$2',[agencyId,identityRole])).rows[0];
    if(mapping&&mapping.worker_actor_id!==WORKER_ACTOR_ID)throw new Error('Agency already has a different automation worker identity.');
    const quoted=(await adminClient.query('SELECT quote_literal($1) AS value',[password])).rows[0].value;
    if(!current)await adminClient.query(`CREATE ROLE ${role} LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOINHERIT NOREPLICATION NOBYPASSRLS PASSWORD ${quoted}`);
    else{await adminClient.query(`ALTER ROLE ${role} LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOINHERIT NOREPLICATION NOBYPASSRLS PASSWORD ${quoted}`);await revokeDirectAutomationScheduleWorkerPrivileges({adminClient,role});}
    if(!memberships.includes('ocs_automation_scheduled_worker'))await adminClient.query(`GRANT ocs_automation_scheduled_worker TO ${role}`);
    if(mapping)await adminClient.query("UPDATE agency_automation_scheduled_worker_identities SET status='active' WHERE agency_id=$1 AND db_role=$2",[agencyId,identityRole]);
    else await adminClient.query(`INSERT INTO agency_automation_scheduled_worker_identities(agency_id,db_role,worker_actor_id,status) VALUES($1,$2,$3,'active')`,[agencyId,identityRole,WORKER_ACTOR_ID]);
    await adminClient.query('COMMIT');
    return Object.freeze({role,agencyId,workerActorId:WORKER_ACTOR_ID});
  }catch(error){await adminClient.query('ROLLBACK').catch(()=>{});throw error;}
}
