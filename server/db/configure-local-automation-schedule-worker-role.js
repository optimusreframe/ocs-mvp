import pg from 'pg';
import path from 'node:path';
import {pathToFileURL} from 'node:url';
import {assertOcsLocalAdminMigrationDatabaseUrl,localAdminDatabaseUrl} from './local-config.js';
import {provisionLocalAutomationScheduleWorkerRole} from './automation-scheduled-worker-role.js';
import {runLocalOperationSafely} from '../safe-operational-error.js';

async function configure(){
  if(process.env.OCS_RUNTIME!=='local-development')throw new Error('Automation schedule worker setup is local-development only.');
  const password=process.env.OCS_AUTOMATION_SCHEDULE_WORKER_DATABASE_PASSWORD;
  const agencyId=process.env.OCS_AUTOMATION_SCHEDULE_WORKER_AGENCY_ID;
  if(typeof password!=='string'||password.length<32)throw new Error('Set OCS_AUTOMATION_SCHEDULE_WORKER_DATABASE_PASSWORD to a generated local secret of at least 32 characters.');
  const admin=new pg.Client({connectionString:assertOcsLocalAdminMigrationDatabaseUrl(localAdminDatabaseUrl()).href,application_name:'ocs-local-automation-schedule-worker-role-setup'});
  try{await admin.connect();await provisionLocalAutomationScheduleWorkerRole({adminClient:admin,password,agencyId});process.stdout.write('Local automation schedule worker identity configured; secret remains in the environment only.\n');}
  finally{await admin.end().catch(()=>{});}
}
if(process.argv[1]&&import.meta.url===pathToFileURL(path.resolve(process.argv[1])).href)await runLocalOperationSafely('Automation schedule worker role setup',configure);
