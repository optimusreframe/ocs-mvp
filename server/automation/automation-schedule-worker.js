import path from 'node:path';
import {pathToFileURL} from 'node:url';
import {Pool} from 'pg';
import {assertOcsLocalDatabaseUrl,localAutomationScheduleWorkerDatabaseUrl} from '../db/local-config.js';
import {LOCAL_AUTOMATION_SCHEDULE_WORKER_ACTOR_ID} from '../db/automation-scheduled-worker-role.js';
import {runLocalOperationSafely} from '../safe-operational-error.js';
import {createAutomationScheduleWorker} from './automation-schedule-worker-core.js';
import {createAutomationScheduleWorkerRepository} from './automation-schedule-worker-repository.js';

const UUID=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export async function runLocalAutomationScheduleWorker({env=process.env,signal,onResult=(result)=>process.stdout.write(`automation schedule worker: ${result.status}\n`),poolFactory=(options)=>new Pool(options),pollIntervalMs=5000,sleep}={}){
  if(env.OCS_RUNTIME!=='local-development')throw new Error('Automation schedule worker is restricted to OCS_RUNTIME=local-development.');
  const agencyId=env.OCS_AUTOMATION_SCHEDULE_WORKER_AGENCY_ID;
  if(!UUID.test(agencyId??''))throw new Error('Set OCS_AUTOMATION_SCHEDULE_WORKER_AGENCY_ID to one configured local agency.');
  const databaseUrl=assertOcsLocalDatabaseUrl(localAutomationScheduleWorkerDatabaseUrl({env}),'ocs_automation_scheduled_worker_local');
  const pool=poolFactory({connectionString:databaseUrl.href,max:1,application_name:'ocs-local-automation-schedule-worker'});
  const repository=createAutomationScheduleWorkerRepository({pool,agencyId,workerActorId:LOCAL_AUTOMATION_SCHEDULE_WORKER_ACTOR_ID});
  try{
    const client=await pool.connect();
    try{
      await client.query('BEGIN READ ONLY');
      await client.query('SET LOCAL ROLE ocs_automation_scheduled_worker');
      await client.query("SELECT set_config('ocs.agency_id',$1,true),set_config('ocs.actor_id',$2,true)",[agencyId,LOCAL_AUTOMATION_SCHEDULE_WORKER_ACTOR_ID]);
      const identity=(await client.query('SELECT public.app_verify_automation_scheduled_worker_identity($1) AS allowed',[agencyId])).rows[0]?.allowed===true;
      await client.query('COMMIT');
      if(!identity)throw new Error('Local automation worker identity is not active for this agency.');
    }finally{client.release();}
    return await createAutomationScheduleWorker({repository,pollIntervalMs,...(sleep?{sleep}:{})}).run({signal,onResult});
  }catch{throw new Error('Automation schedule worker stopped after a local processing error.');}
  finally{await pool.end();}
}

export function installAutomationScheduleWorkerShutdownHandlers({controller=new AbortController(),processObject=process}={}){
  if(!(controller instanceof AbortController)||!processObject||typeof processObject.once!=='function'||typeof processObject.removeListener!=='function')throw new TypeError('Worker shutdown handling requires an abort controller and process-like event source.');
  const shutdown=()=>controller.abort();processObject.once('SIGINT',shutdown);processObject.once('SIGTERM',shutdown);
  return Object.freeze({controller,remove:()=>{processObject.removeListener('SIGINT',shutdown);processObject.removeListener('SIGTERM',shutdown);}});
}

if(process.argv[1]&&import.meta.url===pathToFileURL(path.resolve(process.argv[1])).href){
  const shutdown=installAutomationScheduleWorkerShutdownHandlers();
  try{await runLocalOperationSafely('Automation schedule worker',()=>runLocalAutomationScheduleWorker({signal:shutdown.controller.signal}));}
  finally{shutdown.remove();}
}
