const uuidPattern=/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const positiveIntegerPattern=/^[1-9][0-9]*$/;

function assertContext({agencyId,actorId}={}){
  if(!uuidPattern.test(agencyId??'')||!uuidPattern.test(actorId??''))throw new TypeError('Document blob effect transaction requires a tenant and worker actor.');
}

/** PostgreSQL adapter for the disabled, worker-only removal effect contract. */
export function createDocumentBlobRemovalEffectDatabase(pool){
  if(!pool||typeof pool.connect!=='function')throw new TypeError('Document blob effect requires a PostgreSQL pool.');
  return Object.freeze({
    async withTransaction(context,work){
      assertContext(context);
      if(typeof work!=='function')throw new TypeError('Document blob effect transaction requires a callback.');
      const client=await pool.connect();let transactionOpen=false;let discardClient=false;
      try{
        await client.query('BEGIN');transactionOpen=true;
        await client.query("SELECT set_config('ocs.agency_id',$1,true),set_config('ocs.actor_id',$2,true)",[context.agencyId,context.actorId]);
        await client.query('SET LOCAL ROLE ocs_document_blob_retention_worker');
        const transaction=Object.freeze({
          async beginDocumentBlobRemovalEffect({agencyId,intentId,leaseToken,leaseFence}={}){
            if(agencyId!==context.agencyId||!uuidPattern.test(intentId??'')||!uuidPattern.test(leaseToken??'')||!positiveIntegerPattern.test(String(leaseFence??'')))
              throw new TypeError('Document blob effect begin does not match its scoped lease.');
            return (await client.query('SELECT * FROM public.app_begin_document_blob_removal_effect($1,$2,$3,$4)',[agencyId,intentId,leaseToken,leaseFence])).rows;
          },
          async finishDocumentBlobRemovalEffect({agencyId,intentId,leaseToken,leaseFence,outcome,receipt=null,retrySeconds=null,reason=null}={}){
            if(agencyId!==context.agencyId||!uuidPattern.test(intentId??'')||!uuidPattern.test(leaseToken??'')
              ||!positiveIntegerPattern.test(String(leaseFence??''))||!['bytes_removed','retry_wait','reconcile_required'].includes(outcome))
              throw new TypeError('Document blob effect finish does not match its scoped lease or outcome.');
            return (await client.query('SELECT * FROM public.app_finish_document_blob_removal_effect($1,$2,$3,$4,$5,$6::jsonb,$7,$8)',[
              agencyId,intentId,leaseToken,leaseFence,outcome,receipt===null?null:JSON.stringify(receipt),retrySeconds,reason,
            ])).rows;
          },
        });
        const result=await work(transaction);
        await client.query('COMMIT');transactionOpen=false;
        return result;
      }catch(error){
        if(transactionOpen){
          try{await client.query('ROLLBACK');}
          catch{discardClient=true;}
        }
        throw error;
      }finally{client.release(discardClient);}
    },
  });
}
