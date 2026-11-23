const UUID=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function assertIdentity(agencyId,workerActorId){
  if(!UUID.test(agencyId??'')||!UUID.test(workerActorId??''))throw new TypeError('Automation schedule worker identity is invalid.');
}

async function workerTransaction(pool,agencyId,workerActorId,callback,signal){
  const client=await pool.connect();
  let transactionMayBeOpen=false;
  let discardClient=false;
  try{
    transactionMayBeOpen=true;
    await client.query('BEGIN');
    await client.query('SET LOCAL ROLE ocs_automation_scheduled_worker');
    await client.query("SELECT set_config('ocs.agency_id',$1,true),set_config('ocs.actor_id',$2,true)",[agencyId,workerActorId]);
    const identity=(await client.query('SELECT public.app_verify_automation_scheduled_worker_identity($1) AS allowed',[agencyId])).rows[0];
    if(identity?.allowed!==true)throw new Error('Automation schedule worker identity is not authorized.');
    if(signal?.aborted)throw Object.assign(new Error('Automation schedule worker operation was interrupted.'),{code:'OCS_AUTOMATION_SCHEDULE_INTERRUPTED'});
    const result=await callback(client);
    if(signal?.aborted)throw Object.assign(new Error('Automation schedule worker operation was interrupted.'),{code:'OCS_AUTOMATION_SCHEDULE_INTERRUPTED'});
    await client.query('COMMIT');
    transactionMayBeOpen=false;
    return result;
  }catch(error){
    if(transactionMayBeOpen){
      try{await client.query('ROLLBACK');}
      catch{discardClient=true;}
    }
    throw error;
  }
  finally{client.release(discardClient);}
}

export function createAutomationScheduleWorkerRepository({pool,agencyId,workerActorId}={}){
  if(!pool||typeof pool.connect!=='function')throw new TypeError('Automation schedule worker requires a PostgreSQL pool.');
  assertIdentity(agencyId,workerActorId);
  return Object.freeze({
    async lease({leaseSeconds=300,signal}={}){
      if(!Number.isInteger(leaseSeconds)||leaseSeconds<30||leaseSeconds>900)throw new TypeError('Automation schedule lease duration is invalid.');
      return workerTransaction(pool,agencyId,workerActorId,async(client)=>{
        const result=await client.query('SELECT * FROM public.app_lease_automation_scheduled_action($1,$2)',[agencyId,leaseSeconds]);
        return result.rows[0]??null;
      },signal);
    },
    async finish({actionId,leaseToken,signal}={}){
      if(!UUID.test(actionId??'')||!UUID.test(leaseToken??''))throw new TypeError('Automation schedule completion identity is invalid.');
      return workerTransaction(pool,agencyId,workerActorId,async(client)=>{
        const result=await client.query('SELECT * FROM public.app_finish_automation_scheduled_action($1,$2,$3)',[agencyId,actionId,leaseToken]);
        return result.rows[0]??null;
      },signal);
    },
  });
}
